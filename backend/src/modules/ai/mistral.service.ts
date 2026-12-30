import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { z } from 'zod';
import { AiAnalysisResponse, AiAnalysisResponseSchema } from './ai-response.schema';
import { coerceToSchemaShape } from './response-coercion';
import { ImageAnalysisResponse, ImageAnalysisResponseSchema } from './image-analysis.schema';
import { AplusContentResponse, AplusContentResponseSchema } from './aplus-content.schema';

export class AiUnavailableError extends Error {}
export class AiResponseInvalidError extends Error {}

export type AiProviderName = 'OPENROUTER' | 'GROQ' | 'MISTRAL';

interface ProviderConfig {
  baseUrl: string;
  apiKeyEnvVar: string;
  /** Env var names the user can set to override the default model for this provider. */
  modelEnvVar: string;
  visionModelEnvVar: string;
  defaultModel: string;
  defaultVisionModel: string | null; // null = this provider has no free vision option
  /** Set when images are in the request — some providers need this for OpenAI-compatible image_url objects vs a plain string. */
  imageUrlShape: 'object' | 'string';
  extraHeaders?: Record<string, string>;
}

/**
 * Three providers, picked by AI_PROVIDER in .env — all OpenAI-compatible chat-completions APIs,
 * so swapping is just a different base URL/key/model, not a different integration.
 *
 *  - OPENROUTER (default): "openrouter/free" auto-routes to whichever free model on OpenRouter
 *    currently supports what the request needs (JSON mode, and vision when images are attached),
 *    so this doesn't break when any one free model gets retired or renamed.
 *  - GROQ: fastest, genuinely free, but has NO vision model on its free tier — analyzeImages()
 *    refuses with a clear error rather than a confusing API failure if this is selected.
 *  - MISTRAL: kept for anyone with a Mistral key (free or paid) — this is what the app used
 *    exclusively before; MISTRAL_MODEL/MISTRAL_VISION_MODEL env vars still work as before.
 */
const PROVIDERS: Record<AiProviderName, ProviderConfig> = {
  OPENROUTER: {
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    apiKeyEnvVar: 'OPENROUTER_API_KEY',
    modelEnvVar: 'OPENROUTER_MODEL',
    visionModelEnvVar: 'OPENROUTER_VISION_MODEL',
    defaultModel: 'openrouter/free',
    defaultVisionModel: 'openrouter/free',
    imageUrlShape: 'object',
    extraHeaders: { 'X-Title': 'Amazon Intel Platform' },
  },
  GROQ: {
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    apiKeyEnvVar: 'GROQ_API_KEY',
    modelEnvVar: 'GROQ_MODEL',
    visionModelEnvVar: 'GROQ_VISION_MODEL',
    defaultModel: 'llama-3.3-70b-versatile',
    defaultVisionModel: null,
    imageUrlShape: 'object',
  },
  MISTRAL: {
    baseUrl: 'https://api.mistral.ai/v1/chat/completions',
    apiKeyEnvVar: 'MISTRAL_API_KEY',
    modelEnvVar: 'MISTRAL_MODEL',
    visionModelEnvVar: 'MISTRAL_VISION_MODEL',
    defaultModel: 'mistral-large-latest',
    defaultVisionModel: 'mistral-large-latest',
    imageUrlShape: 'string',
  },
};

const SYSTEM_PROMPT = `You are an Amazon listing analysis assistant.
STRICT RULES:
- Only use facts explicitly provided in the input. Never invent product facts,
  certifications, statistics, awards, test results, or claims.
- Never copy competitor text verbatim; only use it for gap analysis.
- Never state or imply an exact sales figure unless it was supplied as a fact.
- Never guarantee Amazon policy approval — flag issues as "potential" only.
- Respond with ONLY a single JSON object matching EXACTLY this shape — these
  exact key names, these exact types. Do not rename keys, do not nest objects
  where a plain string is shown, do not omit any key (use an empty array []
  or empty string "" if you have nothing to put there):
{
  "score": 0,
  "summary": "",
  "strengths": ["plain string", "plain string"],
  "weaknesses": ["plain string", "plain string"],
  "recommendations": [
    {
      "priority": "HIGH",
      "issue": "",
      "reason": "",
      "suggested_action": "",
      "expected_impact": "",
      "confidence": 0.5
    }
  ],
  "optimized_content": {
    "title": "",
    "bullets": ["plain string"],
    "description": "",
    "backend_keywords": ["plain string"]
  },
  "compliance_warnings": ["plain string"],
  "unsupported_claims": ["plain string"]
}
- "priority" must be exactly one of "HIGH", "MEDIUM", "LOW" (uppercase).
- "confidence" is a number between 0 and 1.
- strengths, weaknesses, compliance_warnings, and unsupported_claims are
  arrays of plain strings — NEVER arrays of objects.
- No markdown, no code fences, no commentary before or after the JSON.`;

const IMAGE_SYSTEM_PROMPT = `You are an Amazon listing image quality assistant.
STRICT RULES:
- Only describe what is visibly present in the images. Never invent product
  specifications, materials, or claims that aren't visible.
- Never guarantee Amazon image-policy compliance — flag issues as "potential" only.
- Respond with ONLY a single JSON object matching EXACTLY this shape:
{
  "overall_score": 0,
  "images": [
    { "image_score": 0, "problems": ["plain string"], "recommendations": ["plain string"] }
  ]
}
- "images" must have exactly one entry per image you were shown, in the same order.
- No markdown, no code fences, no commentary before or after the JSON.`;

const APLUS_SYSTEM_PROMPT = `You are an Amazon A+ Content planning assistant.
STRICT RULES:
- Only use facts explicitly provided in the input. Never invent company
  history, certifications, awards, manufacturing details, or claims.
- Never disparage or fabricate specs for named competitor products — use
  them only for a factual, neutral comparison table if verified facts allow it.
- Never guarantee Amazon approval — flag issues as "potential" only.
- image_recommendation must be a text description of what an image SHOULD
  show — never a generated image, a URL, or a claim that an image exists.
- Respond with ONLY a single JSON object matching EXACTLY this shape:
{
  "overview": "",
  "brand_story": { "headline": "", "body": "" },
  "modules": [
    { "module_type": "", "headline": "", "body": "", "image_recommendation": "" }
  ],
  "comparison_table": {
    "headers": ["plain string"],
    "rows": [{ "label": "", "values": ["plain string"] }]
  },
  "compliance_warnings": ["plain string"]
}
- Set "brand_story" to null (not omitted) if no brand info was supplied.
- Set "comparison_table" to null (not omitted) if no competitors were supplied.
- No markdown, no code fences, no commentary before or after the JSON.`;

type ChatContent = string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: string | { url: string } }>;

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: ChatContent;
}

/**
 * Centralized Mistral service (§29). This is the ONLY place in the codebase
 * that talks to the Mistral API. Callers must pass already-normalized,
 * DB-sourced structured input — never raw provider payloads.
 */
@Injectable()
export class MistralService {
  private readonly logger = new Logger(MistralService.name);
  private readonly providerName: AiProviderName;
  private readonly provider: ProviderConfig;
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly visionModel: string | null;

  constructor(private readonly config: ConfigService) {
    const requested = (this.config.get<string>('AI_PROVIDER') ?? 'OPENROUTER').toUpperCase();
    this.providerName = (requested in PROVIDERS ? requested : 'OPENROUTER') as AiProviderName;
    if (!(requested in PROVIDERS)) {
      this.logger.warn(`Unknown AI_PROVIDER "${requested}" — falling back to OPENROUTER. Valid values: OPENROUTER, GROQ, MISTRAL.`);
    }
    this.provider = PROVIDERS[this.providerName];
    this.apiKey = this.config.get<string>(this.provider.apiKeyEnvVar);
    this.model = this.config.get<string>(this.provider.modelEnvVar) ?? this.provider.defaultModel;
    this.visionModel = this.config.get<string>(this.provider.visionModelEnvVar) ?? this.provider.defaultVisionModel;
  }

  /** Deterministic cache key for ai_analyses.input_hash (§31). */
  hashInput(analysisType: string, structuredInput: unknown): string {
    return createHash('sha256')
      .update(analysisType + JSON.stringify(structuredInput))
      .digest('hex');
  }

  /** Exposes the active model name so callers can key their own cache lookups by it. */
  getModel(): string {
    return this.model;
  }

  getVisionModel(): string | null {
    return this.visionModel;
  }

  /** Which provider is actually answering calls right now — useful for error messages and logs. */
  getProviderName(): AiProviderName {
    return this.providerName;
  }

  async analyze(
    analysisType: string,
    structuredInput: Record<string, unknown>,
    userInstructions: string,
  ): Promise<AiAnalysisResponse> {
    this.requireApiKey();

    const prompt = [
      `ANALYSIS TYPE: ${analysisType}`,
      `INPUT DATA (verified facts only — do not go beyond this):`,
      JSON.stringify(structuredInput, null, 2),
      '',
      `TASK: ${userInstructions}`,
    ].join('\n');

    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ];

    const call = () => this.postChatCompletion(messages, this.model);
    const raw = await call();
    return this.parseAndValidate(raw, call, AiAnalysisResponseSchema, coerceToSchemaShape);
  }

  /**
   * Vision-capable analysis (§33). imageUrls must be publicly accessible URLs. The image_url
   * shape differs per provider: Mistral takes a plain string; OpenRouter/Groq (and OpenAI-
   * compatible APIs generally) take { url: string } — see ProviderConfig.imageUrlShape.
   */
  async analyzeImages(instructions: string, imageUrls: string[]): Promise<ImageAnalysisResponse> {
    this.requireApiKey();
    if (!this.visionModel) {
      throw new AiUnavailableError(
        `${this.providerName} has no free vision model — set AI_PROVIDER=OPENROUTER for image analysis (Groq's free tier is text-only)`,
      );
    }
    if (imageUrls.length === 0) {
      throw new Error('At least one image URL is required');
    }

    const content: ChatContent = [
      { type: 'text', text: instructions },
      ...imageUrls.map((url) => ({
        type: 'image_url' as const,
        image_url: this.provider.imageUrlShape === 'object' ? { url } : url,
      })),
    ];

    const messages: ChatMessage[] = [
      { role: 'system', content: IMAGE_SYSTEM_PROMPT },
      { role: 'user', content },
    ];

    const call = () => this.postChatCompletion(messages, this.visionModel as string);
    const raw = await call();
    return this.parseAndValidate(raw, call, ImageAnalysisResponseSchema);
  }

  /** A+ Content module planning (§34). Text-only — uses the standard text model, not vision. */
  async generateAplusContent(
    structuredInput: Record<string, unknown>,
    userInstructions: string,
  ): Promise<AplusContentResponse> {
    this.requireApiKey();

    const prompt = [
      `INPUT DATA (verified facts only — do not go beyond this):`,
      JSON.stringify(structuredInput, null, 2),
      '',
      `TASK: ${userInstructions}`,
    ].join('\n');

    const messages: ChatMessage[] = [
      { role: 'system', content: APLUS_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ];

    const call = () => this.postChatCompletion(messages, this.model);
    const raw = await call();
    return this.parseAndValidate(raw, call, AplusContentResponseSchema);
  }

  private requireApiKey(): void {
    if (!this.apiKey) {
      throw new AiUnavailableError(
        `${this.provider.apiKeyEnvVar} is not set — AI_PROVIDER is "${this.providerName}". Either set ${this.provider.apiKeyEnvVar}, or set AI_PROVIDER to a different provider you have a key for (OPENROUTER, GROQ, MISTRAL).`,
      );
    }
  }

  private async postChatCompletion(messages: ChatMessage[], model: string): Promise<string> {
    const timeoutMs = Number(this.config.get<string>('AI_TIMEOUT_MS') ?? this.config.get<string>('MISTRAL_TIMEOUT_MS') ?? 180_000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(this.provider.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          ...this.provider.extraHeaders,
        },
        body: JSON.stringify({
          model,
          messages,
          response_format: { type: 'json_object' },
          temperature: 0.3,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.logger.error(`Mistral request failed: ${res.status} ${res.statusText} — body: ${body.slice(0, 500)}`);
        throw new AiUnavailableError(`Mistral HTTP ${res.status}`);
      }

      const data = await res.json();
      this.logger.log(`Mistral raw response (first 500 chars): ${JSON.stringify(data).slice(0, 500)}`);
      return data?.choices?.[0]?.message?.content ?? '';
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        this.logger.error(`Mistral request timed out after ${timeoutMs}ms`);
        throw new AiUnavailableError('Mistral request timed out');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Validate → retry once → attempt bracket-repair → controlled error (§30). Generic over the response schema so both text and vision paths share this logic. */
  private async parseAndValidate<T>(
    raw: string,
    retry: () => Promise<string>,
    schema: z.ZodType<T>,
    coerce?: (input: unknown) => unknown,
  ): Promise<T> {
    const attempt = (text: string) => {
      const parsed = JSON.parse(text);
      const shaped = coerce ? coerce(parsed) : parsed;
      return schema.parse(shaped);
    };

    try {
      return attempt(raw);
    } catch (err) {
      this.logger.warn(`AI response failed validation, retrying once. Raw (first 1000 chars): ${raw.slice(0, 1000)}`);
      this.logger.warn(`Validation error: ${this.describeZodError(err)}`);
    }

    let retried = '';
    try {
      retried = await retry();
      return attempt(retried);
    } catch (err) {
      this.logger.warn(`AI response failed validation on retry, attempting repair. Raw (first 1000 chars): ${retried.slice(0, 1000)}`);
      this.logger.warn(`Validation error: ${this.describeZodError(err)}`);
    }

    try {
      const repaired = this.repairJson(raw);
      return attempt(repaired);
    } catch (err) {
      this.logger.error(`AI response failed validation after repair. Raw (first 1500 chars): ${raw.slice(0, 1500)}`);
      throw new AiResponseInvalidError(
        `AI response did not conform to schema after retry + repair: ${(err as Error).message}`,
      );
    }
  }

  private describeZodError(err: unknown): string {
    if (err instanceof Error && 'issues' in err) {
      return JSON.stringify((err as any).issues);
    }
    return (err as Error)?.message ?? String(err);
  }

  private repairJson(text: string): string {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('No JSON object found in response');
    return text.slice(start, end + 1);
  }
}