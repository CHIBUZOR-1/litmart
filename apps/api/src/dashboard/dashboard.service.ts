import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { RevenueAnalyticsQueryDto } from './dto/revenue-analytics-query.dto.js';
import { Prisma } from '../generated/prisma/client.js';

type SupportedCurrency = 'NGN' | 'USD';

type CurrencyTotals = Record<SupportedCurrency, number>;

@Injectable()
export class DashboardService {
    constructor(private readonly prisma: PrismaService) {}

    async getSalesOverview() {
        const [payments, totalOrders] = await Promise.all([
            this.prisma.$queryRaw<
                {
                    currency: SupportedCurrency;
                    revenue: Prisma.Decimal;
                    orderCount: bigint;
                }[]
            >(Prisma.sql`
                SELECT
                    currency,
                    SUM(amount) AS revenue,
                    COUNT(DISTINCT "orderId") AS "orderCount"
                FROM "Payment"
                WHERE status = 'SUCCESS'
                GROUP BY currency
            `),

            this.prisma.order.count({
                where: {
                    status: {
                        in: ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'],
                    },
                },
            }),
        ]);

        const revenue: CurrencyTotals = {
            NGN: 0,
            USD: 0,
        };

        const paidOrders: CurrencyTotals = {
            NGN: 0,
            USD: 0,
        };

        const averageOrderValue: CurrencyTotals = {
            NGN: 0,
            USD: 0,
        };

        for (const payment of payments) {
            const currency = payment.currency;

            const amount = Number(payment.revenue);
            const count = Number(payment.orderCount);

            revenue[currency] = amount;
            paidOrders[currency] = count;

            averageOrderValue[currency] = count > 0 ? Number((amount / count).toFixed(2)) : 0;
        }

        return {
            totalOrders,
            revenue,
            paidOrders,
            averageOrderValue,
        };
    }

    async getRevenueAnalytics(query: RevenueAnalyticsQueryDto) {
        const { groupBy = 'day', startDate, endDate } = query;
        const now = new Date();

        const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Lagos',
        }).format(now);

        if (startDate && startDate > today) {
            throw new BadRequestException('startDate cannot be in the future');
        }

        if (endDate && endDate > today) {
            throw new BadRequestException('endDate cannot be in the future');
        }

        if (startDate && endDate && startDate > endDate) {
            throw new BadRequestException('startDate cannot be later than endDate');
        }

        const lagosDate = new Date(
            now.toLocaleString('en-US', { timeZone: 'Africa/Lagos' }),
        );

        const defaultStart = new Date(lagosDate);

        if (groupBy === 'day') {
            defaultStart.setDate(defaultStart.getDate() - 29);
        } else if (groupBy === 'week') {
            defaultStart.setDate(defaultStart.getDate() - 7 * 11);
        } else {
            defaultStart.setMonth(defaultStart.getMonth() - 11);
        }

        const truncUnit = {
            day: 'day',
            week: 'week',
            month: 'month',
        }[groupBy];

        const effectiveStart = startDate
            ? new Date(`${startDate}T00:00:00+01:00`)
            : new Date(
                `${defaultStart.getFullYear()}-${String(defaultStart.getMonth() + 1).padStart(2, '0')}-${String(defaultStart.getDate()).padStart(2, '0')}T00:00:00+01:00`,
            );

        const effectiveEnd = endDate
            ? new Date(
                new Date(`${endDate}T00:00:00+01:00`).getTime() +
                24 * 60 * 60 * 1000,
            )
            : new Date(
                new Date(
                    `${lagosDate.getFullYear()}-${String(lagosDate.getMonth() + 1).padStart(2, '0')}-${String(lagosDate.getDate()).padStart(2, '0')}T00:00:00+01:00`,
                ).getTime() + 24 * 60 * 60 * 1000,
            );
        
        const rangeInDays = Math.ceil(
            (effectiveEnd.getTime() - effectiveStart.getTime()) /
                (1000 * 60 * 60 * 24),
        );

        const maxRangeInDays = {
            day: 366,
            week: 365 * 5,
            month: 365 * 10,
        }[groupBy];

        if (rangeInDays > maxRangeInDays) {
            throw new BadRequestException(
                `The maximum date range for ${groupBy} grouping is ${maxRangeInDays} days`,
            );
        }

        const revenue = await this.prisma.$queryRaw<
            {
                period: string;
                currency: string;
                revenue: Prisma.Decimal;
                paymentCount: bigint;
            }[]
        >(Prisma.sql`
            SELECT
                TO_CHAR(
                    DATE_TRUNC(
                        ${truncUnit},
                        "paidAt" AT TIME ZONE 'Africa/Lagos'
                    ),
                    'YYYY-MM-DD'
                ) AS period,
                currency,
                SUM(amount) AS revenue,
                COUNT(id) AS "paymentCount"
            FROM "Payment"
            WHERE status = 'SUCCESS'
                AND "paidAt" IS NOT NULL
                AND "paidAt" >= ${effectiveStart}
                AND "paidAt" < ${effectiveEnd}
            GROUP BY period, currency
            ORDER BY period ASC, currency ASC
        `);

        const getLagosDateString = (date: Date) =>
            new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Africa/Lagos',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            }).format(date);

        const startDateString = startDate ?? getLagosDateString(effectiveStart);
        const endDateString = endDate ?? getLagosDateString(
            new Date(effectiveEnd.getTime() - 1),
        );

        const [startYear, startMonth, startDay] = startDateString
            .split('-')
            .map(Number);

        const [endYear, endMonth, endDay] = endDateString
            .split('-')
            .map(Number);

        const currentPeriod = new Date(Date.UTC(startYear, startMonth - 1, startDay));
        const lastPeriod = new Date(Date.UTC(endYear, endMonth - 1, endDay));

        if (groupBy === 'week') {
            currentPeriod.setUTCDate(
                currentPeriod.getUTCDate() - ((currentPeriod.getUTCDay() + 6) % 7),
            );

            lastPeriod.setUTCDate(
                lastPeriod.getUTCDate() - ((lastPeriod.getUTCDay() + 6) % 7),
            );
        } else if (groupBy === 'month') {
            currentPeriod.setUTCDate(1);
            lastPeriod.setUTCDate(1);
        }

        const periods: string[] = [];

        while (currentPeriod <= lastPeriod) {
            periods.push(
                [
                    currentPeriod.getUTCFullYear(),
                    String(currentPeriod.getUTCMonth() + 1).padStart(2, '0'),
                    String(currentPeriod.getUTCDate()).padStart(2, '0'),
                ].join('-'),
            );

            if (groupBy === 'day') {
                currentPeriod.setUTCDate(currentPeriod.getUTCDate() + 1);
            } else if (groupBy === 'week') {
                currentPeriod.setUTCDate(currentPeriod.getUTCDate() + 7);
            } else {
                currentPeriod.setUTCMonth(currentPeriod.getUTCMonth() + 1);
            }
        }
        const revenueMap = new Map(
            revenue.map((row) => {
                const periodKey = row.period;

                return [
                    `${periodKey}-${row.currency}`,
                    {
                        revenue: Number(row.revenue),
                        paymentCount: Number(row.paymentCount),
                    },
                ];
            }),
        );

        const result = [];

        for (const periodKey of periods) {

            for (const currency of ['NGN', 'USD']) {
                const data = revenueMap.get(`${periodKey}-${currency}`);

                result.push({
                    period: periodKey,
                    currency,
                    revenue: data?.revenue ?? 0,
                    paymentCount: data?.paymentCount ?? 0,
                });
            }
        }

        return result;
    }
}
