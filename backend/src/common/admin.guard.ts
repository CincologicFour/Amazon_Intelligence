import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Restricts an endpoint to the owner(s) listed in ADMIN_EMAILS (comma-separated). Use AFTER
 * SupabaseAuthGuard. Needed because sign-up is open: any registered user passes SupabaseAuthGuard,
 * which is fine for market data but not for your private stock and cost data.
 * With ADMIN_EMAILS unset, nobody gets in — it fails closed.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user;
    const allowed = (this.config.get<string>('ADMIN_EMAILS') ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);

    if (allowed.length === 0) {
      throw new ForbiddenException('ADMIN_EMAILS is not set on the server, so admin-only features are switched off.');
    }
    const email = String(user?.email ?? '').toLowerCase();
    // An unconfirmed address could be claimed by anyone, so it never counts as the owner.
    if (!email || !user?.email_confirmed_at || !allowed.includes(email)) {
      throw new ForbiddenException('This feature is only available to the account owner.');
    }
    return true;
  }
}
