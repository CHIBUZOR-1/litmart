import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { ReviewsQueryDto } from './dto/reviews-query.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { AdminReviewsQueryDto } from './dto/admin-reviews-query.dto.js';

@Injectable()
export class ReviewsService {
    constructor(private readonly prisma: PrismaService) {}
    // Create a Review
    async create(userId: string, dto: CreateReviewDto) {
        const { productId, rating, title, comment } = dto;

        // Verify product exists
        const product = await this.prisma.product.findUnique({
            where: { id: productId },
            select: { id: true },
        });

        if (!product) {
            throw new NotFoundException('Product not found');
        }

        // Verify customer has purchased and received this product
        const hasPurchased = await this.prisma.orderItem.findFirst({
            where: {
                productId,
                order: {
                    userId,
                    status: 'DELIVERED',
                },
            },
            select: { id: true },
        });

        if (!hasPurchased) {
            throw new BadRequestException(
                'You can only review products you have purchased and received',
            );
        }

        // Prevent duplicate reviews
        const existingReview = await this.prisma.review.findUnique({
            where: {
                userId_productId: {
                    userId,
                    productId,
                },
            },
            select: { id: true },
        });

        if (existingReview) {
            throw new ConflictException(
                'You have already reviewed this product',
            );
        }

        // Create review
        return this.prisma.review.create({
            data: {
                userId,
                productId,
                rating,
                title,
                comment,
            },
        });
    }

    // Get Approved Product Reviews
    async findProductReviews(productId: string, query: ReviewsQueryDto) {
        const { page, limit } = query;
        const skip = (page - 1) * limit;

        // Verify product exists
        const product = await this.prisma.product.findUnique({
            where: { id: productId },
            select: { id: true },
        });

        if (!product) {
            throw new NotFoundException('Product not found');
        }

        // Fetch approved reviews and total count
        const [reviews, totalReviews] = await this.prisma.$transaction([
            this.prisma.review.findMany({
                where: {
                    productId,
                    isApproved: true,
                },
                include: {
                    user: {
                        select: {
                            firstName: true,
                            lastName: true,
                        },
                    },
                },
                orderBy: {
                    createdAt: 'desc',
                },
                skip,
                take: limit,
            }),

            this.prisma.review.count({
                where: {
                    productId,
                    isApproved: true,
                },
            }),
        ]);

        return {
            data: reviews.map(({ user, ...review }) => ({
                ...review,
                reviewer: `${user.firstName} ${user.lastName}`,
            })),
            meta: {
                total: totalReviews,
                page,
                limit,
                totalPages: Math.ceil(totalReviews / limit),
                hasNextPage: page * limit < totalReviews,
                hasPreviousPage: page > 1,
            },
        };
    }

    // Get Customer's Reviews
    async findMyReviews(userId: string, query: ReviewsQueryDto) {
        const { page, limit } = query;
        const skip = (page - 1) * limit;

        const where = { userId };

        const [reviews, totalReviews] = await this.prisma.$transaction([
            this.prisma.review.findMany({
                where,
                include: {
                    product: {
                        select: {
                            id: true,
                            name: true,
                            slug: true,
                            images: {
                                orderBy: { sortOrder: 'asc' },
                                take: 1,
                                select: {
                                    url: true,
                                },
                            },
                        },
                    },
                },
                orderBy: {
                    createdAt: 'desc',
                },
                skip,
                take: limit,
            }),

            this.prisma.review.count({ where }),
        ]);

        return {
            data: reviews,
            meta: {
                total: totalReviews,
                page,
                limit,
                totalPages: Math.ceil(totalReviews / limit),
                hasNextPage: page * limit < totalReviews,
                hasPreviousPage: page > 1,
            },
        };
    }

    // Update Customer's Review
    async update(userId: string, reviewId: string, dto: UpdateReviewDto) {
        if (
            dto.rating === undefined &&
            dto.title === undefined &&
            dto.comment === undefined
        ) {
            throw new BadRequestException('Provide at least one field to update');
        }
        // Verify review exists and belongs to customer
        const review = await this.prisma.review.findFirst({
            where: {
                id: reviewId,
                userId,
            },
            select: {
                id: true,
            },
        });

        if (!review) {
            throw new NotFoundException('Review not found');
        }

        // Update review and reset approval
        return this.prisma.review.update({
            where: {
                id: reviewId,
            },
            data: {
                ...(dto.rating !== undefined && { rating: dto.rating }),
                ...(dto.title !== undefined && { title: dto.title }),
                ...(dto.comment !== undefined && { comment: dto.comment }),
                isApproved: false,
            },
        });
    }

    // Delete Customer's Review
    async remove(userId: string, reviewId: string) {
        // Verify review exists and belongs to customer
        const review = await this.prisma.review.findFirst({
            where: {
                id: reviewId,
                userId,
            },
            select: {
                id: true,
            },
        });

        if (!review) {
            throw new NotFoundException('Review not found');
        }

        return this.prisma.review.delete({
            where: {
                id: reviewId,
            },
        });
    }

    // Get All Reviews (Admin)
    async findAllForAdmin(query: AdminReviewsQueryDto) {
        const { page, limit, isApproved } = query;
        const skip = (page - 1) * limit;

        const where = {
            ...(isApproved !== undefined && { isApproved }),
        };

        const [reviews, totalReviews] = await this.prisma.$transaction([
            this.prisma.review.findMany({
                where,
                include: {
                    user: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            email: true,
                        },
                    },
                    product: {
                        select: {
                            id: true,
                            name: true,
                            slug: true,
                        },
                    },
                },
                orderBy: {
                    createdAt: 'desc',
                },
                skip,
                take: limit,
            }),

            this.prisma.review.count({ where }),
        ]);

        return {
            data: reviews,
            meta: {
                total: totalReviews,
                page,
                limit,
                totalPages: Math.ceil(totalReviews / limit),
                hasNextPage: page * limit < totalReviews,
                hasPreviousPage: page > 1,
            },
        };
    }

    // Update Review Approval Status (Admin)
    async updateApproval(reviewId: string, isApproved: boolean) {
        const review = await this.prisma.review.findUnique({
            where: { id: reviewId },
            select: { id: true },
        });

        if (!review) {
            throw new NotFoundException('Review not found');
        }

        return this.prisma.review.update({
            where: { id: reviewId },
            data: { isApproved },
        });
    }

    // Delete Review (Admin)
    async removeForAdmin(reviewId: string) {
        const review = await this.prisma.review.findUnique({
            where: { id: reviewId },
            select: { id: true },
        });

        if (!review) {
            throw new NotFoundException('Review not found');
        }

        return this.prisma.review.delete({
            where: { id: reviewId },
        });
    }
}
