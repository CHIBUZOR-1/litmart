import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { MergeRecentlyViewedDto } from './dto/merge-recently-viewed.dto.js';

@Injectable()
export class RecentlyViewedService {
    constructor(private readonly prisma: PrismaService) {}
    async recordView(userId: string, productId: string) {
        // Verify that the product exists and is available.
        const product = await this.prisma.product.findFirst({
            where: {
                id: productId,
                isActive: true,
                isArchived: false,
            },
            select: { id: true },
        });

        if (!product) {
            throw new NotFoundException('Product not found');
        }

        return this.prisma.$transaction(async (tx) => {
            // Serialize recently-viewed updates for this user.
            await tx.$queryRaw`
                SELECT id
                FROM "User"
                WHERE id = ${userId}
                FOR UPDATE
            `;

            // Move the product to the front or create it.
            await tx.recentlyViewed.upsert({
                where: {
                    userId_productId: {
                        userId,
                        productId,
                    },
                },
                update: {
                    viewedAt: new Date(),
                },
                create: {
                    userId,
                    productId,
                },
            });

            // Keep only the six newest products.
            const olderViews = await tx.recentlyViewed.findMany({
                where: { userId },
                orderBy: [
                    { viewedAt: 'desc' },
                    { id: 'desc' },
                ],
                skip: 6,
                select: { id: true },
            });

            if (olderViews.length > 0) {
                await tx.recentlyViewed.deleteMany({
                    where: {
                        id: {
                            in: olderViews.map((view) => view.id),
                        },
                    },
                });
            }

            return { message: 'Product view recorded successfully' };
        });
    }

    async getRecentlyViewed(userId: string) {
        return this.prisma.recentlyViewed.findMany({
            where: {
                userId,
                product: {
                    isActive: true,
                    isArchived: false,
                },
            },
            orderBy: [
                { viewedAt: 'desc' },
                { id: 'desc' },
            ],
            take: 6,
            include: {
                product: {
                    include: {
                        category: true,
                        images: {
                            orderBy: {
                                sortOrder: 'asc',
                            },
                        },
                        attributes: {
                            include: {
                                values: true,
                            },
                        },
                        variants: {
                            where: {
                                isActive: true,
                            },
                            include: {
                                attributes: {
                                    include: {
                                        attributeValue: {
                                            include: {
                                                attribute: true,
                                            },
                                        },
                                    },
                                },
                                images: {
                                    orderBy: {
                                        sortOrder: 'asc',
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
    }

    async mergeGuestHistory(userId: string, dto: MergeRecentlyViewedDto) {
        return this.prisma.$transaction(async (tx) => {
            // Serialize history changes for this customer.
            await tx.$queryRaw`
                SELECT id
                FROM "User"
                WHERE id = ${userId}
                FOR UPDATE
            `;

            const now = new Date();

            // Remove duplicate guest entries, keeping the newest timestamp.
            const guestHistory = new Map<string, Date>();

            for (const item of dto.items) {
                const incomingDate = new Date(item.viewedAt);

                // Do not allow future timestamps.
                const viewedAt =
                    incomingDate > now ? now : incomingDate;

                const existingDate = guestHistory.get(item.productId);

                if (!existingDate || viewedAt > existingDate) {
                    guestHistory.set(item.productId, viewedAt);
                }
            }

            const productIds = [...guestHistory.keys()];

            // Only merge products that are currently available.
            const products = await tx.product.findMany({
                where: {
                    id: { in: productIds },
                    isActive: true,
                    isArchived: false,
                },
                select: { id: true },
            });

            const validProductIds = products.map((product) => product.id);

            // Retrieve existing history for these products.
            const existingViews = await tx.recentlyViewed.findMany({
                where: {
                    userId,
                    productId: { in: validProductIds },
                },
                select: {
                    productId: true,
                    viewedAt: true,
                },
            });

            const existingViewMap = new Map(
                existingViews.map((view) => [view.productId, view.viewedAt]),
            );

            for (const productId of validProductIds) {
                const incomingDate = guestHistory.get(productId)!;
                const existingDate = existingViewMap.get(productId);

                if (!existingDate) {
                    await tx.recentlyViewed.create({
                        data: {
                            userId,
                            productId,
                            viewedAt: incomingDate,
                        },
                    });
                } else if (incomingDate > existingDate) {
                    await tx.recentlyViewed.update({
                        where: {
                            userId_productId: {
                                userId,
                                productId,
                            },
                        },
                        data: {
                            viewedAt: incomingDate,
                        },
                    });
                }
            }

            // Retain only the six newest products.
            const olderViews = await tx.recentlyViewed.findMany({
                where: { userId },
                orderBy: [
                    { viewedAt: 'desc' },
                    { id: 'desc' },
                ],
                skip: 6,
                select: { id: true },
            });

            if (olderViews.length > 0) {
                await tx.recentlyViewed.deleteMany({
                    where: {
                        id: {
                            in: olderViews.map((view) => view.id),
                        },
                    },
                });
            }

            return {
                message: 'Recently viewed history merged successfully',
            };
        });
    }
}
