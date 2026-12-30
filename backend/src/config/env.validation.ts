import { z } from 'zod';

/**
 * Validates required environment variables at boot. Fails fast with a clear
 * error instead of letting undefined secrets propagate silently (§41/§59).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:3000'),

  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Optional at boot — features that need them fail gracefully at call time
  // with PROVIDER_UNAVAILABLE / AI_UNAVAILABLE rather than crashing the app.
  MISTRAL_API_KEY: z.string().optional(),
  MISTRAL_MODEL: z.string().default('mistral-large-latest'),
  KEEPA_API_KEY: z.string().optional(),
  RAPIDAPI_KEY: z.string().optional(),
  AMAZON_DATA_PROVIDER: z.enum(['KEEPA', 'RAPIDAPI', 'SPAPI', 'MOCK']).default('RAPIDAPI'),
  SPAPI_CLIENT_ID: z.string().optional(),
  SPAPI_CLIENT_SECRET: z.string().optional(),
  SPAPI_REFRESH_TOKEN: z.string().optional(),
  SPAPI_SELLER_ID: z.string().optional(),

  // Tracked Products refresh — see README. CRON_SECRET guards the external-scheduler endpoint.
  CRON_SECRET: z.string().optional(),
  TRACKING_CRON_ENABLED: z.string().optional(),
  TRACKED_MAX_PER_USER: z.string().optional(),
  TRACKED_STALE_HOURS: z.string().optional(),
  LISTINGS_IMPORT_USER_ID: z.string().optional(),

  // Linnworks (read-only) + who counts as the owner for admin-only features.
  LINNWORKS_APPLICATION_ID: z.string().optional(),
  LINNWORKS_APPLICATION_SECRET: z.string().optional(),
  LINNWORKS_TOKEN: z.string().optional(),
  LINNWORKS_LOCATION_ID: z.string().optional(),
  ADMIN_EMAILS: z.string().optional(),

  DEFAULT_MARKETPLACE: z.string().default('UK'),
  REDIS_URL: z.string().optional(),
  ENCRYPTION_KEY: z.string().optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration:\n${parsed.error.issues
        .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
        .join('\n')}`,
    );
  }
  return parsed.data;
}
