import { Module } from '@nestjs/common';
import { RecentlyViewedService } from './recently-viewed.service.js';
import { RecentlyViewedController } from './recently-viewed.controller.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [AuthModule],
  providers: [RecentlyViewedService],
  controllers: [RecentlyViewedController]
})
export class RecentlyViewedModule {}
