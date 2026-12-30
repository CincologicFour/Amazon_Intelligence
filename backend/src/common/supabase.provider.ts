import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { Provider } from '@nestjs/common';

export const SUPABASE_CLIENT = 'SUPABASE_CLIENT';

/**
 * Server-side Supabase client using the SERVICE ROLE key — never sent to
 * the frontend (§41). RLS is still defined on every table as defense in
 * depth in case this key is ever misused.
 */
export const supabaseProvider: Provider = {
  provide: SUPABASE_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    createClient(
      config.get<string>('NEXT_PUBLIC_SUPABASE_URL')!,
      config.get<string>('SUPABASE_SERVICE_ROLE_KEY')!,
    ),
};
