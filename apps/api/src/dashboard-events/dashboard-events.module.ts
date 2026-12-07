import { Global, Module } from '@nestjs/common';
import { DashboardEventsService } from './dashboard-events.service.js';
import { DashboardEventsController } from './dashboard-events.controller.js';
import { AuthModule } from '../auth/auth.module.js';

@Global()
@Module({
  imports: [AuthModule],
  providers: [DashboardEventsService],
  exports: [DashboardEventsService],
  controllers: [DashboardEventsController],
})
export class DashboardEventsModule {}
