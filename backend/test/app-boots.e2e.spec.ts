// Required env vars only need to be *present and well-formed* for this test — no real
// backend is called, we're only checking that Nest's dependency graph resolves.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://example.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key';

import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';

/**
 * Catches "Nest can't resolve dependencies of X" errors at test time instead of
 * only when someone runs `npm run start` — every provider's dependencies must be
 * satisfiable from its own module (or an imported one), not just present somewhere
 * in the app.
 */
describe('AppModule', () => {
  it('resolves every provider without missing dependencies', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    await app.close();
  }, 20000);
});
