import { ConfigService } from '@nestjs/config';
import { SpApiAuthService } from '../src/modules/provider/spapi-auth.service';

function svc(vars: Record<string, string | undefined>) {
  const config = { get: (k: string) => vars[k] } as unknown as ConfigService;
  return new SpApiAuthService(config);
}

describe('SpApiAuthService — credential resolution', () => {
  it('is configured with the documented SPAPI_* names', () => {
    expect(svc({ SPAPI_CLIENT_ID: 'a', SPAPI_CLIENT_SECRET: 'b', SPAPI_REFRESH_TOKEN: 'c' }).isConfigured()).toBe(true);
  });

  it('falls back to the desktop tool\'s SP_API_* names', () => {
    expect(svc({ SP_API_CLIENT_ID: 'a', SP_API_CLIENT_SECRET: 'b', SP_API_REFRESH_TOKEN: 'c' }).isConfigured()).toBe(true);
  });

  it('trims whitespace and surrounding quotes some editors leave behind', () => {
    expect(svc({ SPAPI_CLIENT_ID: ' "a" ', SPAPI_CLIENT_SECRET: "'b'", SPAPI_REFRESH_TOKEN: 'c' }).isConfigured()).toBe(true);
  });

  it('is not configured when any one credential is missing or blank', () => {
    expect(svc({ SPAPI_CLIENT_ID: 'a', SPAPI_CLIENT_SECRET: 'b' }).isConfigured()).toBe(false);
    expect(svc({ SPAPI_CLIENT_ID: 'a', SPAPI_CLIENT_SECRET: '', SPAPI_REFRESH_TOKEN: 'c' }).isConfigured()).toBe(false);
  });

  it('does not mix SPAPI_ and SP_API_ across different fields incorrectly', () => {
    // SPAPI_CLIENT_ID present but the other two only under SP_API_* — should still resolve all three independently.
    expect(svc({ SPAPI_CLIENT_ID: 'a', SP_API_CLIENT_SECRET: 'b', SP_API_REFRESH_TOKEN: 'c' }).isConfigured()).toBe(true);
  });

  it('getSellerId supports both names and trims', () => {
    expect(svc({ SP_API_SELLER_ID: ' A1B2C3 ' }).getSellerId()).toBe('A1B2C3');
    expect(svc({}).getSellerId()).toBeUndefined();
  });
});
