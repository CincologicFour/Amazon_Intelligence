import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const AUTH_URL = 'https://api.linnworks.net/api/Auth/AuthorizeByApplication';
// Linnworks sessions are short-lived; re-authorize well before they could lapse (and on any 401).
const SESSION_REUSE_MS = 20 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;

export class LinnworksError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

interface Session {
  token: string;
  server: string;
  expiresAt: number;
}

/**
 * Thin, read-only client for the Linnworks REST API. You give it three long-lived values from the
 * Linnworks Developer Portal (Application ID, Application Secret, and the token created when you install
 * the app); it exchanges them for a short-lived session token and the right regional server, then caches that.
 */
@Injectable()
export class LinnworksClient {
  private readonly logger = new Logger(LinnworksClient.name);
  private session: Session | null = null;

  constructor(private readonly config: ConfigService) {}

  missingSettings(): string[] {
    return ['LINNWORKS_APPLICATION_ID', 'LINNWORKS_APPLICATION_SECRET', 'LINNWORKS_TOKEN'].filter((k) => !this.config.get<string>(k)?.trim());
  }

  isConfigured(): boolean {
    return this.missingSettings().length === 0;
  }

  /** Which regional server the account lives on (host only — never the token). */
  async serverHost(): Promise<string> {
    return new URL((await this.getSession()).server).host;
  }

  async call<T = unknown>(path: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.callOnce<T>(path, params, true);
  }

  private async callOnce<T>(path: string, params: Record<string, unknown>, retryOnAuthFailure: boolean): Promise<T> {
    const session = await this.getSession();
    // Linnworks takes form fields: plain strings as-is, everything else (numbers, booleans, arrays) as JSON.
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) form.set(key, typeof value === 'string' ? value : JSON.stringify(value));

    const res = await fetch(`${session.server}/api/${path}`, {
      method: 'POST',
      headers: { Authorization: session.token, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.status === 401 && retryOnAuthFailure) {
      this.session = null; // session expired early — get a fresh one and try once more
      return this.callOnce<T>(path, params, false);
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      throw new LinnworksError(`Linnworks ${path} failed (HTTP ${res.status})${body ? `: ${body}` : ''}`, res.status);
    }
    return (await res.json()) as T;
  }

  private async getSession(): Promise<Session> {
    if (this.session && this.session.expiresAt > Date.now()) return this.session;
    const missing = this.missingSettings();
    if (missing.length > 0) throw new LinnworksError(`Not configured — missing ${missing.join(', ')}`);

    const res = await fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        applicationId: this.config.get<string>('LINNWORKS_APPLICATION_ID')!.trim(),
        applicationSecret: this.config.get<string>('LINNWORKS_APPLICATION_SECRET')!.trim(),
        token: this.config.get<string>('LINNWORKS_TOKEN')!.trim(),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      throw new LinnworksError(`Linnworks rejected the credentials (HTTP ${res.status})${body ? `: ${body}` : ''}`, res.status);
    }
    const json: any = await res.json();
    if (!json?.Token) throw new LinnworksError('Linnworks sign-in succeeded but returned no session token');

    this.session = {
      token: json.Token,
      server: String(json.Server ?? 'https://api.linnworks.net').replace(/\/+$/, ''),
      expiresAt: Date.now() + SESSION_REUSE_MS,
    };
    this.logger.log(`Linnworks session started on ${new URL(this.session.server).host}`);
    return this.session;
  }
}
