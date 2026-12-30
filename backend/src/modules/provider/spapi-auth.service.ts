import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderUnavailableError } from './provider.interface';

const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';

/** Strips surrounding quotes/whitespace some editors leave in .env values, and treats "" as unset. */
function clean(value: string | undefined): string | undefined {
  const v = value?.trim().replace(/^['"]|['"]$/g, '');
  return v ? v : undefined;
}

/**
 * Exchanges the long-lived SP-API refresh token for a short-lived access
 * token (~1 hour), and caches it in memory until it's about to expire.
 * This LWA token flow is a stable, well-documented Amazon endpoint —
 * confidently implementable without live testing, unlike response shapes
 * from data endpoints (which DO need verification against real calls).
 */
@Injectable()
export class SpApiAuthService {
  private readonly logger = new Logger(SpApiAuthService.name);
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly refreshToken?: string;
  private warnedOnce = false;

  private cachedToken: { accessToken: string; expiresAt: number } | null = null;

  constructor(private readonly config: ConfigService) {
    // Also accept the desktop tool's SP_API_* naming (with an underscore between SP and API) —
    // an easy mix-up if you're copying credentials over from that tool's .env.
    this.clientId = clean(this.config.get<string>('SPAPI_CLIENT_ID')) ?? clean(this.config.get<string>('SP_API_CLIENT_ID'));
    this.clientSecret = clean(this.config.get<string>('SPAPI_CLIENT_SECRET')) ?? clean(this.config.get<string>('SP_API_CLIENT_SECRET'));
    this.refreshToken = clean(this.config.get<string>('SPAPI_REFRESH_TOKEN')) ?? clean(this.config.get<string>('SP_API_REFRESH_TOKEN'));
  }

  /** Your seller (merchant) ID — Seller Central > Account Info > Merchant Token. Needed to tell which offer is yours. */
  getSellerId(): string | undefined {
    return clean(this.config.get<string>('SPAPI_SELLER_ID')) ?? clean(this.config.get<string>('SP_API_SELLER_ID'));
  }

  isConfigured(): boolean {
    const ok = !!(this.clientId && this.clientSecret && this.refreshToken);
    if (!ok && !this.warnedOnce) {
      this.warnedOnce = true;
      const missing = [
        !this.clientId && 'SPAPI_CLIENT_ID',
        !this.clientSecret && 'SPAPI_CLIENT_SECRET',
        !this.refreshToken && 'SPAPI_REFRESH_TOKEN',
      ].filter(Boolean);
      this.logger.warn(
        `AMAZON_DATA_PROVIDER=SPAPI but missing from .env: ${missing.join(', ')}. ` +
          `Check the file is named exactly ".env" (in backend/ or the project root), the variable names match exactly, ` +
          `and you restarted the server after editing it.`,
      );
    }
    return ok;
  }

  async getAccessToken(): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError('SPAPI', 'SPAPI_CLIENT_ID/SPAPI_CLIENT_SECRET/SPAPI_REFRESH_TOKEN not set');
    }

    // Reuse the cached token until 60s before it actually expires.
    if (this.cachedToken && this.cachedToken.expiresAt - 60_000 > Date.now()) {
      return this.cachedToken.accessToken;
    }

    const res = await fetch(LWA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken!,
        client_id: this.clientId!,
        client_secret: this.clientSecret!,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.error(`LWA token exchange failed: ${res.status} — ${body.slice(0, 500)}`);
      throw new ProviderUnavailableError('SPAPI', `LWA token exchange HTTP ${res.status}`);
    }

    const data = await res.json();
    this.cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return this.cachedToken.accessToken;
  }
}
