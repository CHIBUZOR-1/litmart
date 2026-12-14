import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AccessGuard } from '../auth/guards/access.guard.js';
import { RecentlyViewedService } from './recently-viewed.service.js';
import { MergeRecentlyViewedDto } from './dto/merge-recently-viewed.dto.js';

type AuthenticatedRequest = Request & {
    user: { sub: string };
};

@Controller('recently-viewed')
@UseGuards(AccessGuard)
export class RecentlyViewedController {
    constructor(
        private readonly recentlyViewedService: RecentlyViewedService,
    ) {}

    @Post(':productId')
    recordView(
        @Req() req: AuthenticatedRequest,
        @Param('productId') productId: string,
    ) {
        return this.recentlyViewedService.recordView(
            req.user.sub,
            productId,
        );
    }

    @Get()
    getRecentlyViewed(@Req() req: AuthenticatedRequest) {
        return this.recentlyViewedService.getRecentlyViewed(req.user.sub);
    }

    @Post('merge')
    mergeGuestHistory(
        @Req() req: AuthenticatedRequest,
        @Body() dto: MergeRecentlyViewedDto,
    ) {
        return this.recentlyViewedService.mergeGuestHistory(
            req.user.sub,
            dto,
        );
    }
}
