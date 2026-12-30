import { Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { supabaseProvider } from '../../common/supabase.provider';

@Module({
  controllers: [AccountController],
  providers: [AccountService, supabaseProvider],
  exports: [AccountService],
})
export class AccountModule {}