import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Role, Roles } from '../auth/decorators/roles.decorator.js';
import { AccessGuard } from '../auth/guards/access.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { DashboardService } from './dashboard.service.js';
import { RevenueAnalyticsQueryDto } from './dto/revenue-analytics-query.dto.js';

@Controller('dashboard')
@UseGuards(AccessGuard, RolesGuard)
@Roles(Role.ADMIN)
export class DashboardController {
    constructor(private readonly dashboardService: DashboardService) {}
    
    @Get('overview')
    getSalesOverview() {
        return this.dashboardService.getSalesOverview();
    }

    @Get('revenue')
    getRevenueAnalytics(@Query() query: RevenueAnalyticsQueryDto) {
        return this.dashboardService.getRevenueAnalytics(query);
    }
}
