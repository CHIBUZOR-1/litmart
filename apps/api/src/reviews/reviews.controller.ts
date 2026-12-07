import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessGuard } from '../auth/guards/access.guard.js';
import type { Request } from 'express';
import { ReviewsService } from './reviews.service.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { ReviewsQueryDto } from './dto/reviews-query.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { Role, Roles } from '../auth/decorators/roles.decorator.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AdminReviewsQueryDto } from './dto/admin-reviews-query.dto.js';
import { UpdateReviewApprovalDto } from './dto/update-review-approval.dto.js';

type AuthenticatedRequest = Request & {
    user: {
        sub: string;
    };
};

@Controller('reviews')
@UseGuards(AccessGuard)
export class ReviewsController {
    constructor(private readonly reviewsService: ReviewsService) {}

    // Create a Review
    @Post()
    create(
        @Req() req: AuthenticatedRequest,
        @Body() dto: CreateReviewDto,
    ) {
        return this.reviewsService.create(req.user.sub, dto);
    }

    // Get Approved Product Reviews
    @Public()
    @Get('product/:productId')
    findProductReviews(
        @Param('productId') productId: string,
        @Query() query: ReviewsQueryDto,
    ) {
        return this.reviewsService.findProductReviews(productId, query);
    }

    // Get Customer's Reviews
    @Get('my-reviews')
    findMyReviews(
        @Req() req: AuthenticatedRequest,
        @Query() query: ReviewsQueryDto,
    ) {
        return this.reviewsService.findMyReviews(req.user.sub, query);
    }

    // Update Customer's Review
    @Patch(':reviewId')
    update(
        @Req() req: AuthenticatedRequest,
        @Param('reviewId') reviewId: string,
        @Body() dto: UpdateReviewDto,
    ) {
        return this.reviewsService.update(req.user.sub, reviewId, dto);
    }

    // Delete Customer's Review
    @Delete(':reviewId')
    remove(
        @Req() req: AuthenticatedRequest,
        @Param('reviewId') reviewId: string,
    ) {
        return this.reviewsService.remove(req.user.sub, reviewId);
    }

    // Get All Reviews (Admin)
    @Roles(Role.ADMIN)
    @UseGuards(RolesGuard)
    @Get('admin')
    findAllForAdmin(@Query() query: AdminReviewsQueryDto) {
        return this.reviewsService.findAllForAdmin(query);
    }

    // Update Review Approval Status (Admin)
    @Roles(Role.ADMIN)
    @UseGuards(RolesGuard)
    @Patch('admin/:reviewId/approval')
    updateApproval(
        @Param('reviewId') reviewId: string,
        @Body() dto: UpdateReviewApprovalDto,
    ) {
        return this.reviewsService.updateApproval(
            reviewId,
            dto.isApproved,
        );
    }

    // Delete Review (Admin)
    @Roles(Role.ADMIN)
    @UseGuards(RolesGuard)
    @Delete('admin/:reviewId')
    removeForAdmin(@Param('reviewId') reviewId: string) {
        return this.reviewsService.removeForAdmin(reviewId);
    }
}
