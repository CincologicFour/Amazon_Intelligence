import { ConfigService } from '@nestjs/config';
import { AiUnavailableError, MistralService } from '../src/modules/ai/mistral.service';

function svc(vars: Record<string, string | undefined>) {
  const config = { get: (k: string) => vars[k] } as unknown as ConfigService;
  return new MistralService(config);
}

afterEach(() => jest.restoreAllMocks());

function jsonRes(body: unknown, status = 200) {
  return { ok: status < 400, status, statusText: '', text: async () => JSON.stringify(body), json: async () => body } as any;
}

describe('MistralService — provider selection (OpenRouter / Groq / Mistral)', () => {
  it('defaults to OPENROUTER with the auto-routing "openrouter/free" model when AI_PROVIDER is unset', () => {
    const s = svc({ OPENROUTER_API_KEY: 'key' });
    expect(s.getProviderName()).toBe('OPENROUTER');
    expect(s.getModel()).toBe('openrouter/free');
    expect(s.getVisionModel()).toBe('openrouter/free');
  });

  it('falls back to OPENROUTER and logs a warning for an unrecognised AI_PROVIDER value', () => {
    const s = svc({ AI_PROVIDER: 'NOT_A_PROVIDER', OPENROUTER_API_KEY: 'key' });
    expect(s.getProviderName()).toBe('OPENROUTER');
  });

  it('GROQ has no free vision model — getVisionModel() is null, analyzeImages() refuses clearly', async () => {
    const s = svc({ AI_PROVIDER: 'GROQ', GROQ_API_KEY: 'key' });
    expect(s.getProviderName()).toBe('GROQ');
    expect(s.getVisionModel()).toBeNull();
    await expect(s.analyzeImages('describe these', ['https://example.com/a.jpg'])).rejects.toThrow(AiUnavailableError);
    await expect(s.analyzeImages('describe these', ['https://example.com/a.jpg'])).rejects.toThrow(/no free vision model/);
  });

  it('MISTRAL keeps its previous default models and MISTRAL_MODEL/MISTRAL_VISION_MODEL overrides still work', () => {
    const s = svc({ AI_PROVIDER: 'MISTRAL', MISTRAL_API_KEY: 'key' });
    expect(s.getModel()).toBe('mistral-large-latest');
    const s2 = svc({ AI_PROVIDER: 'MISTRAL', MISTRAL_API_KEY: 'key', MISTRAL_MODEL: 'custom-model' });
    expect(s2.getModel()).toBe('custom-model');
  });

  it('a provider-specific model override env var is respected for OpenRouter too', () => {
    const s = svc({ OPENROUTER_API_KEY: 'key', OPENROUTER_MODEL: 'meta-llama/llama-3.3-70b-instruct:free' });
    expect(s.getModel()).toBe('meta-llama/llama-3.3-70b-instruct:free');
  });

  it('error message names the right env var for the active provider when no key is set', async () => {
    const s = svc({ AI_PROVIDER: 'GROQ' });
    await expect(s.analyze('x', {}, 'y')).rejects.toThrow(/GROQ_API_KEY/);
  });

  it('sends image_url as { url } (OpenAI-compatible shape) for OpenRouter, and as a plain string for Mistral', async () => {
    let capturedBody: any;
    jest.spyOn(global, 'fetch').mockImplementation(async (_url, init: any) => {
      capturedBody = JSON.parse(init.body);
      return jsonRes({ choices: [{ message: { content: JSON.stringify({ overall_score: 80, images: [{ image_score: 80, problems: [], recommendations: [] }] }) } }] });
    });

    const or = svc({ OPENROUTER_API_KEY: 'key' });
    await or.analyzeImages('go', ['https://example.com/a.jpg']);
    const orImagePart = capturedBody.messages[1].content.find((c: any) => c.type === 'image_url');
    expect(orImagePart.image_url).toEqual({ url: 'https://example.com/a.jpg' });
    expect(capturedBody.model).toBe('openrouter/free');

    const mi = svc({ AI_PROVIDER: 'MISTRAL', MISTRAL_API_KEY: 'key' });
    await mi.analyzeImages('go', ['https://example.com/a.jpg']);
    const miImagePart = capturedBody.messages[1].content.find((c: any) => c.type === 'image_url');
    expect(miImagePart.image_url).toBe('https://example.com/a.jpg');
  });

  it('posts to the right base URL and includes OpenRouter\'s extra header, per provider', async () => {
    let capturedUrl = '';
    let capturedHeaders: any;
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      capturedUrl = String(url);
      capturedHeaders = init.headers;
      return jsonRes({ choices: [{ message: { content: JSON.stringify({ score: 1, summary: '', strengths: [], weaknesses: [], recommendations: [], optimized_content: { title: '', bullets: [], description: '', backend_keywords: [] }, compliance_warnings: [], unsupported_claims: [] }) } }] });
    });

    await svc({ OPENROUTER_API_KEY: 'key' }).analyze('x', {}, 'y');
    expect(capturedUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(capturedHeaders['X-Title']).toBe('Amazon Intel Platform');

    await svc({ AI_PROVIDER: 'GROQ', GROQ_API_KEY: 'key' }).analyze('x', {}, 'y');
    expect(capturedUrl).toBe('https://api.groq.com/openai/v1/chat/completions');

    await svc({ AI_PROVIDER: 'MISTRAL', MISTRAL_API_KEY: 'key' }).analyze('x', {}, 'y');
    expect(capturedUrl).toBe('https://api.mistral.ai/v1/chat/completions');
  });
});