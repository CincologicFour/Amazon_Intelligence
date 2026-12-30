import { Module } from '@nestjs/common';
import { LinnworksClient } from './linnworks.client';
import { LinnworksController } from './linnworks.controller';
import { LinnworksService } from './linnworks.service';

@Module({
  controllers: [LinnworksController],
  providers: [LinnworksClient, LinnworksService],
  exports: [LinnworksClient],
})
export class LinnworksModule {}
