// src/payments/payments.service.ts
import { HttpService } from '@nestjs/axios';
import { BadGatewayException, BadRequestException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { InitializePaymentDto } from './dto/initializePayment.dto.js';
import { AxiosError } from 'axios';
import crypto from 'node:crypto';
import { OrdersService } from '../orders/orders.service.js';
import { PaymentProvider, ReconciliationReason } from '../generated/prisma/enums.js';
import { Prisma } from '../generated/prisma/client.js';
import { StockDeductionError } from '../orders/errors/stock-deduction.error.js';
import { DashboardEventsService } from '../dashboard-events/dashboard-events.service.js';

type PaystackInitializeResponse = {
    status: boolean;
    message: string;
    data: {
        authorization_url: string;
        access_code: string;
        reference: string;
    };
};

type PaystackVerifyResponse = {
    status: boolean;
    message: string;
    data: {
        id: number;
        status: string;
        reference: string;
        amount: number;
        currency: string;
        transaction_date: string;
        paid_at: string | null;
        channel: string;
        gateway_response: string;
        metadata: {
            orderId?: string;
            paymentId?: string;
        };
    };
};

@Injectable()
export class PaymentsService {
    private readonly paystackSecretKey: string;
    private readonly paystackBaseUrl: string;

    constructor(
        private readonly configService: ConfigService,
        private readonly httpService: HttpService,
        private readonly prisma: PrismaService,
        private readonly ordersService: OrdersService,
        private readonly dashboardEventsService: DashboardEventsService,
    ) {
        this.paystackSecretKey =
            this.configService.getOrThrow<string>('PAYSTACK_SECRET_KEY');

        this.paystackBaseUrl =
            this.configService.getOrThrow<string>('PAYSTACK_BASE_URL');
    }

    private verifyPaystackSignature(
        rawBody: Buffer | undefined,
        signature: string | undefined,
    ): boolean {
        if (!rawBody || !signature) {
            return false;
        }

        const expectedSignature = crypto
            .createHmac('sha512', this.paystackSecretKey)
            .update(rawBody)
            .digest('hex');

        const receivedBuffer = Buffer.from(signature, 'hex');
        const expectedBuffer = Buffer.from(expectedSignature, 'hex');

        if (
            receivedBuffer.length !== expectedBuffer.length ||
            receivedBuffer.length === 0
        ) {
            return false;
        }

        return crypto.timingSafeEqual(
            receivedBuffer,
            expectedBuffer,
        );
    }

    async handleWebhook(
        rawBody: Buffer | undefined,
        signature: string | undefined,
    ) {
        // Verify that the request genuinely came from Paystack.
        const isValid = this.verifyPaystackSignature(
            rawBody,
            signature,
        );

        if (!isValid) {
            throw new UnauthorizedException(
                'Invalid Paystack webhook signature',
            );
        }

        let event: {
            event?: string;
            data?: {
                reference?: string;
            };
        };

        try {
            event = JSON.parse(rawBody!.toString('utf8'));
        } catch {
            throw new BadRequestException(
                'Invalid webhook payload',
            );
        }

        // We only process successful charge events.
        if (event.event !== 'charge.success') {
            return {
                message: 'Webhook event acknowledged',
            };
        }

        const reference = event.data?.reference;

        if (!reference) {
            throw new BadRequestException(
                'Payment reference missing from webhook payload',
            );
        }

        // Find the corresponding Litmart payment.
        const payment = await this.prisma.payment.findFirst({
            where: {
                provider: PaymentProvider.PAYSTACK,
                providerReference: reference,
            },
        });
        
        if (!payment) {
            return {
                message: 'Webhook event acknowledged',
            };
        }

        if (payment.status === 'SUCCESS') {
            return {
                message: 'Payment has already been confirmed',
                reference,
                status: payment.status,
            };
        }

        // Independently verify the transaction with Paystack.
        const transaction =
            await this.verifyPaystackTransaction(reference);

        // Validate the transaction against our payment record.
        if (
            transaction.reference !== payment.providerReference ||
            transaction.amount !== Math.round(Number(payment.amount) * 100) ||
            transaction.currency !== payment.currency ||
            transaction.metadata?.paymentId !== payment.id ||
            transaction.metadata?.orderId !== payment.orderId
        ) {
            throw new BadRequestException(
                'Paystack transaction details do not match our records',
            );
        }

        if (transaction.status !== 'success') {
            return {
                message: 'Payment has not been completed',
                reference,
                status: transaction.status,
            };
        }

        // Use the same idempotent confirmation logic as frontend verification.
        return this.confirmSuccessfulPayment(
            payment.id,
            transaction,
        );
    }

    private async markPaymentForReconciliation(
        tx: Prisma.TransactionClient,
        paymentId: string,
        reason: ReconciliationReason,
        transaction: PaystackVerifyResponse['data'],
    ) {
        const updatedPayment = await tx.payment.update({
            where: { id: paymentId },
            data: {
                status: 'RECONCILIATION_REQUIRED',
                providerTransactionId: String(transaction.id),
                paidAt: transaction.paid_at
                    ? new Date(transaction.paid_at)
                    : new Date(),
                reconciliationReason: reason,
                reconciliationNotes:
                    'Paystack confirmed payment, but automatic order fulfilment was not possible.',
            },
            select: {
                providerReference: true,
                status: true,
            },
        });

        return {
            message: 'Payment requires reconciliation',
            reference: updatedPayment.providerReference,
            status: updatedPayment.status,
        };
    }

    private generatePaymentReference(): string {
        return `LIT-PAY-${Date.now()}-${crypto.randomUUID()}`;
    }

    async initializePayment(userId: string, dto: InitializePaymentDto) {
        const order = await this.prisma.order.findFirst({
            where: {
                id: dto.orderId,
                userId,
            },
            include: {
                user: {
                    select: {
                        email: true,
                    },
                },
            },
        });

        if (!order) {
            throw new NotFoundException('Order not found');
        }

        if (order.provider !== PaymentProvider.PAYSTACK) {
            throw new BadRequestException(
                'This order was not created for Paystack payments',
            );
        }

        if (order.status !== 'PENDING') {
            throw new BadRequestException(
                'This order is not available for payment',
            );
        }

        if (order.reservationReleasedAt) {
            throw new BadRequestException(
                'The stock reservation for this order has been released',
            );
        }

        if (order.expiresAt && order.expiresAt <= new Date()) {
            throw new BadRequestException(
                'This order has expired. Please create a new order',
            );
        }

        // Payment initialization will follow.
        const payment = await this.prisma.$transaction(async (tx) => {
            const lockedOrder = await tx.$queryRaw<{ id: string }[]>`
                SELECT id
                FROM "Order"
                WHERE id = ${dto.orderId}
                AND "userId" = ${userId}
                FOR UPDATE
            `;

            if (lockedOrder.length === 0) {
                throw new NotFoundException('Order not found');
            }

            const currentOrder = await tx.order.findUnique({
                where: {
                    id: dto.orderId,
                },
            });

            if (!currentOrder || currentOrder.status !== 'PENDING') {
                throw new BadRequestException(
                    'This order is not available for payment',
                );
            }

            if (currentOrder.provider !== PaymentProvider.PAYSTACK) {
                throw new BadRequestException(
                    'This order was not created for Paystack payments',
                );
            }

            if (
                currentOrder.reservationReleasedAt ||
                (currentOrder.expiresAt &&
                    currentOrder.expiresAt <= new Date())
            ) {
                throw new BadRequestException(
                    'This order has expired or its stock reservation has been released',
                );
            }

            const existingPayment = await tx.payment.findFirst({
                where: {
                    orderId: currentOrder.id,
                    provider: currentOrder.provider!,
                    status: 'PENDING',
                },
            });

            if (existingPayment) {
                throw new BadRequestException(
                    'A payment attempt is already pending for this order. Please verify its status before retrying.',
                );
            }

            return tx.payment.create({
                data: {
                    orderId: currentOrder.id,
                    userId,
                    provider: currentOrder.provider!,
                    status: 'PENDING',
                    amount: currentOrder.total,
                    currency: currentOrder.currency,
                    providerReference: this.generatePaymentReference(),
                },
            });
        }, {
            maxWait: 10000,
            timeout: 15000,
        });

        try {
            const response = await this.httpService.axiosRef.post<PaystackInitializeResponse>(
                `${this.paystackBaseUrl}/transaction/initialize`,
                {
                    email: order.user.email,
                    amount: Math.round(Number(payment.amount) * 100),
                    currency: payment.currency,
                    reference: payment.providerReference,
                    callback_url: this.configService.getOrThrow<string>(
                        'PAYMENT_CALLBACK_URL',
                    ),
                    metadata: {
                        orderId: order.id,
                        paymentId: payment.id,
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.paystackSecretKey}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            if (!response.data.status) {
                await this.prisma.payment.update({
                    where: { id: payment.id },
                    data: { status: 'FAILED' },
                });

                throw new BadRequestException(
                    response.data.message || 'Paystack initialization failed',
                );
            }

            return {
                message: 'Payment initialized successfully',
                authorizationUrl: response.data.data.authorization_url,
                accessCode: response.data.data.access_code,
                reference: response.data.data.reference,
            };
        } catch (error) {
            if (error instanceof BadRequestException) {
                throw error;
            }
            if (error instanceof AxiosError && error.response) {
                const statusCode = error.response.status;

                if (statusCode >= 400 && statusCode < 500) {
                    await this.prisma.payment.updateMany({
                        where: {
                            id: payment.id,
                            status: 'PENDING',
                        },
                        data: {
                            status: 'FAILED',
                        },
                    });

                    throw new BadRequestException(
                        error.response.data?.message ??
                            'Paystack rejected the payment initialization request',
                    );
                }
            }

            // Network errors and timeouts have an uncertain outcome.
            // Keep the payment pending for reconciliation.
            throw new BadRequestException(
                'Payment initialization could not be confirmed. Please check your payment status before retrying.',
            );
        }
        
    }

    private async verifyPaystackTransaction(reference: string) {
        try {
            const response =
                await this.httpService.axiosRef.get<PaystackVerifyResponse>(
                    `${this.paystackBaseUrl}/transaction/verify/${encodeURIComponent(reference)}`,
                    {
                        headers: {
                            Authorization: `Bearer ${this.paystackSecretKey}`,
                            'Content-Type': 'application/json',
                        },
                    },
                );

            if (!response.data.status) {
                throw new BadGatewayException(
                    response.data.message ||
                        'Unable to verify Paystack transaction',
                );
            }

            return response.data.data;
        } catch (error) {
            if ( error instanceof BadGatewayException || error instanceof ServiceUnavailableException ) {
                throw error;
            }

            if (error instanceof AxiosError) {
                if (error.response) {
                    const status = error.response.status;

                    if (status >= 500 || status === 429) {
                        throw new ServiceUnavailableException(
                            'Paystack is temporarily unavailable. Please try again.',
                        );
                    }

                    throw new BadGatewayException(
                        error.response.data?.message ??
                            'Unable to verify payment with Paystack',
                    );
                }

                // Network errors and timeouts.
                throw new ServiceUnavailableException(
                    'Unable to reach Paystack. Please try again.',
                );
            }

            throw error;
        }
    }

    async verifyPayment(userId: string, reference: string) {
        const payment = await this.prisma.payment.findFirst({
            where: {
                provider: 'PAYSTACK',
                providerReference: reference,
                userId,
            },
        });

        if (!payment) {
            throw new NotFoundException('Payment not found');
        }
        const order = await this.prisma.order.findUnique({
            where: {
                id: payment.orderId,
            },
            include: {
                items: {
                    select: {
                        productId: true,
                        variantId: true,
                        quantity: true,
                    },
                },
            },
        });

        if (!order) {
            throw new NotFoundException('Order not found');
        }

        // Ask Paystack for the transaction's actual status.
        const transaction = await this.verifyPaystackTransaction(reference);

        // Confirm that Paystack returned the expected transaction.
        if (transaction.reference !== payment.providerReference) {
            throw new BadRequestException(
                'Payment reference does not match',
            );
        }

        if (
            transaction.amount !==
            Math.round(Number(payment.amount) * 100)
        ) {
            throw new BadRequestException(
                'Payment amount does not match the order amount',
            );
        }

        if (transaction.currency !== payment.currency) {
            throw new BadRequestException(
                'Payment currency does not match the order currency',
            );
        }

        if (
            transaction.metadata?.paymentId !== payment.id ||
            transaction.metadata?.orderId !== payment.orderId
        ) {
            throw new BadRequestException(
                'Payment metadata does not match our records',
            );
        }

        if (transaction.status !== 'success') {
            if (
                ['failed', 'abandoned'].includes(transaction.status) &&
                payment.status === 'PENDING'
            ) {
                const failedPayment = await this.prisma.payment.updateMany({
                    where: {
                        id: payment.id,
                        status: 'PENDING',
                    },
                    data: {
                        status: 'FAILED',
                    },
                });

                if (failedPayment.count > 0) {
                    this.dashboardEventsService.publish({
                        type: 'payment.failed',
                        data: {
                            paymentId: payment.id,
                            reference: payment.providerReference,
                            orderId: payment.orderId,
                            status: 'FAILED',
                            amount: payment.amount.toString(),
                            currency: payment.currency,
                            timestamp: new Date().toISOString(),
                        },
                    });
                }
            }
            return {
                message:
                    transaction.status === 'pending'
                        ? 'Payment is still being processed'
                        : 'Payment has not been completed',
                reference: transaction.reference,
                status: transaction.status,
            };
        }

        return this.confirmSuccessfulPayment(
            payment.id,
            transaction,
        );
    }

    private async confirmSuccessfulPayment(
        paymentId: string,
        transaction: PaystackVerifyResponse['data'],
    ) {
        const payment = await this.prisma.payment.findUnique({
            where: { id: paymentId },
        });

        if (!payment) {
            throw new NotFoundException('Payment not found');
        }

        const order = await this.prisma.order.findUnique({
            where: { id: payment.orderId },
        });

        if (!order) {
            throw new NotFoundException('Order not found');
        }

        try {
            const result = await this.prisma.$transaction(async (tx) => {
                // Lock the order first to serialize payment, cancellation and expiry.
                const lockedOrder = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id
                    FROM "Order"
                    WHERE id = ${order.id}
                    FOR UPDATE
                `;
    
                if (lockedOrder.length === 0) {
                    throw new NotFoundException('Order not found');
                }
    
                // Lock the payment record.
                const lockedPayment = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id
                    FROM "Payment"
                    WHERE id = ${payment.id}
                    FOR UPDATE
                `;
    
                if (lockedPayment.length === 0) {
                    throw new NotFoundException('Payment not found');
                }
    
                // Re-read both records after acquiring their locks.
                const currentOrder = await tx.order.findUnique({
                    where: { id: order.id },
                    include: {
                        items: {
                            select: {
                                productId: true,
                                variantId: true,
                                quantity: true,
                            },
                        },
                    },
                });
    
                const currentPayment = await tx.payment.findUnique({
                    where: { id: payment.id },
                });
    
                if (!currentOrder || !currentPayment) {
                    throw new NotFoundException('Order or payment not found');
                }
    
                // Prevent duplicate processing.
                if (currentPayment.status === 'SUCCESS') {
                    return {
                        message: 'Payment has already been confirmed',
                        reference: currentPayment.providerReference,
                        status: currentPayment.status,
                    };
                }
    
                // Prevent duplicate reconciliation processing.
                if (currentPayment.status === 'RECONCILIATION_REQUIRED') {
                    return {
                        message: 'Payment requires reconciliation',
                        reference: currentPayment.providerReference,
                        status: currentPayment.status,
                    };
                }
    
                if ( currentPayment.status !== 'PENDING' && currentPayment.status !== 'FAILED' ) {
                    throw new BadRequestException(
                        'This payment is no longer eligible for confirmation',
                    );
                }
    
                if (currentOrder.expiresAt && currentOrder.expiresAt <= new Date()) {
                    return this.markPaymentForReconciliation(
                        tx,
                        currentPayment.id,
                        ReconciliationReason.ORDER_EXPIRED,
                        transaction,
                    );
                }
    
                if (currentOrder.status === 'CANCELLED') {
                    return this.markPaymentForReconciliation(
                        tx,
                        currentPayment.id,
                        ReconciliationReason.ORDER_CANCELLED,
                        transaction,
                    );
                }
    
                if (currentOrder.status !== 'PENDING') {
                    return this.markPaymentForReconciliation(
                        tx,
                        currentPayment.id,
                        ReconciliationReason.ORDER_NOT_PENDING,
                        transaction,
                    );
                }
    
                if (currentOrder.reservationReleasedAt) {
                    return this.markPaymentForReconciliation(
                        tx,
                        currentPayment.id,
                        ReconciliationReason.STOCK_RESERVATION_RELEASED,
                        transaction,
                    );
                }
    
                // Lock and validate the coupon before redemption.
                if (currentOrder.couponId) {
                    const lockedCoupon = await tx.$queryRaw<{ id: string }[]>`
                        SELECT id
                        FROM "Coupon"
                        WHERE id = ${currentOrder.couponId}
                        FOR UPDATE
                    `;
    
                    if (lockedCoupon.length === 0) {
                        throw new NotFoundException('Coupon not found');
                    }
    
                    const coupon = await tx.coupon.findUnique({
                        where: { id: currentOrder.couponId },
                    });
    
                    if (!coupon) {
                        throw new NotFoundException('Coupon not found');
                    }
    
                    if ( coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses ) {
                        return this.markPaymentForReconciliation(
                            tx,
                            currentPayment.id,
                            ReconciliationReason.COUPON_LIMIT_REACHED,
                            transaction,
                        );
                    }
    
                    await tx.coupon.update({
                        where: { id: coupon.id },
                        data: {
                            usedCount: { increment: 1 },
                        },
                    });
    
                    await tx.couponUsage.create({
                        data: {
                            couponId: coupon.id,
                            userId: currentOrder.userId,
                            orderId: currentOrder.id,
                            discountAmount: currentOrder.discountAmount,
                        },
                    });
                }
    
                // Permanently deduct purchased stock and release its reservation.
                await this.ordersService.deductReservedStock(
                    tx,
                    currentOrder.items,
                );
    
                const paidAt = new Date();
    
                await tx.payment.update({
                    where: { id: currentPayment.id },
                    data: {
                        status: 'SUCCESS',
                        paidAt,
                        providerTransactionId: String(transaction.id),
                    },
                });
    
                await tx.order.update({
                    where: { id: currentOrder.id },
                    data: {
                        status: 'CONFIRMED',
                        reservationReleasedAt: paidAt,
                    },
                });
    
                return {
                    message: 'Payment verified and order confirmed successfully',
                    reference: currentPayment.providerReference,
                    status: 'SUCCESS',
                    orderId: currentOrder.id,
                    orderNumber: currentOrder.orderNumber,
                    paidAt,
                    amount: currentPayment.amount,
                    currency: currentPayment.currency,
                };
            }, {
                maxWait: 10000,
                timeout: 15000,
            });
            if (result.status === 'SUCCESS' && 'orderId' in result) {
                this.dashboardEventsService.publish({
                    type: 'payment.successful',
                    data: {
                        paymentId,
                        reference: result.reference,
                        orderId: result.orderId,
                        orderNumber: result.orderNumber,
                        amount: result.amount?.toString(),
                        currency: result.currency,
                        status: result.status,
                        timestamp: new Date().toISOString(),
                    },
                });
            } else if (result.status === 'RECONCILIATION_REQUIRED') {
                this.dashboardEventsService.publish({
                    type: 'payment.reconciliation_required',
                    data: {
                        paymentId,
                        reference: result.reference,
                        status: result.status,
                        timestamp: new Date().toISOString(),
                    },
                });
            }

            return result;
        } catch (error) {
            if (!(error instanceof StockDeductionError)) {
                throw error;
            }

            const result = await this.prisma.$transaction(async (tx) => {
                 // Add the row lock here
                await tx.$queryRaw`
                    SELECT id
                    FROM "Payment"
                    WHERE id = ${paymentId}
                    FOR UPDATE
                `;

                // Then fetch the payment
                const payment = await tx.payment.findUnique({
                    where: { id: paymentId },
                    select: {
                        id: true,
                        providerReference: true,
                        status: true,
                    },
                });

                if (!payment) {
                    throw new NotFoundException('Payment not found');
                }

                if (payment.status === 'SUCCESS') {
                    return {
                        message: 'Payment already confirmed successfully',
                        reference: payment.providerReference,
                        status: payment.status,
                    };
                }

                if ( payment.status !== 'PENDING' && payment.status !== 'FAILED' ) {
                    throw new BadRequestException(
                        'Payment is no longer eligible for reconciliation',
                    );
                }

                return this.markPaymentForReconciliation(
                    tx,
                    payment.id,
                    ReconciliationReason.STOCK_DEDUCTION_FAILED,
                    transaction,
                );
            },
            {
                maxWait: 10000,
                timeout: 15000,
            },);
            if (result.status === 'RECONCILIATION_REQUIRED') {
                this.dashboardEventsService.publish({
                    type: 'payment.reconciliation_required',
                    data: {
                        paymentId,
                        reference: result.reference,
                        status: result.status,
                        timestamp: new Date().toISOString(),
                    },
                });
            }
            return result;
        }
    }

    async getPaymentStatus(userId: string, reference: string) {
        const payment = await this.prisma.payment.findFirst({
            where: {
                provider: 'PAYSTACK',
                providerReference: reference,
                userId,
            },
            select: {
                id: true,
                orderId: true,
                providerReference: true,
                status: true,
                amount: true,
                currency: true,
                paidAt: true,
                createdAt: true,
            },
        });

        if (!payment) {
            throw new NotFoundException('Payment not found');
        }

        return {
            message: 'Payment status retrieved successfully',
            payment,
        };
    }
}
