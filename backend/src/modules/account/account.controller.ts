import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { AccountService } from './account.service';

/**
 * Usage and AI Analysis History — both read-only views over data every lookup/AI call already
 * records (usage_records, ai_analyses), so these needed no new tracking to build.
 *   GET /api/account/usage       -> this month's usage vs plan limits, broken down by action
 *   GET /api/account/ai-history  -> past AI calls (any type), newest first
 */
@Controller('api/account')
@UseGuards(SupabaseAuthGuard)
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('usage')
  usage(@Req() req: any) {
    return this.account.getUsage(req.user.id);
  }

  @Get('ai-history')
  aiHistory(@Req() req: any, @Query('limit') limit?: string) {
    const n = limit ? Math.min(Math.max(Number(limit) || 50, 1), 200) : 50;
    return this.account.getAiHistory(req.user.id, n);
  }
}