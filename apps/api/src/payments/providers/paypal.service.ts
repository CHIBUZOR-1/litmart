import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import axios from 'axios';

type PayPalAccessTokenResponse = {
    access_token: string;
    token_type: string;
    expires_in: number;
};

type PayPalCreateOrderResponse = {
    id: string;
    status: string;
    links: {
        href: string;
        rel: string;
        method: string;
    }[];
};

export type PayPalCaptureResponse = {
    id: string;
    status: string;
    purchase_units: {
        reference_id?: string;
        custom_id?: string;
        invoice_id?: string;
        payments?: {
            captures?: {
                id: string;
                status: string;
                amount: {
                    currency_code: string;
                    value: string;
                };
                custom_id?: string;
                invoice_id?: string;
                create_time?: string;
                update_time?: string;
            }[];
        };
    }[];
};

@Injectable()
export class PayPalService {
    private readonly clientId: string;
    private readonly clientSecret: string;
    private readonly baseUrl: string;
    private readonly returnUrl: string;
    private readonly cancelUrl: string;
    private readonly logger = new Logger(PayPalService.name);

    private accessToken: string | null = null;
    private tokenExpiresAt = 0;

    constructor(
        private readonly configService: ConfigService,
        private readonly httpService: HttpService,
    ) {
        this.clientId = this.configService.getOrThrow<string>('PAYPAL_CLIENT_ID');
        this.clientSecret = this.configService.getOrThrow<string>('PAYPAL_CLIENT_SECRET');
        this.baseUrl = this.configService.getOrThrow<string>('PAYPAL_BASE_URL');
        this.returnUrl = this.configService.getOrThrow<string>('PAYMENT_CALLBACK_URL');
        this.cancelUrl = this.configService.getOrThrow<string>('PAYMENT_CALLBACK_URL');
    }

    async getAccessToken(): Promise<string> {
        // Reuse the cached token while it is still valid.
        if (this.accessToken && Date.now() < this.tokenExpiresAt - 60_000) {
            return this.accessToken;
        }

        try {
            const credentials = Buffer
                .from(`${this.clientId}:${this.clientSecret}`)
                .toString('base64');

            const response = await firstValueFrom(
                this.httpService.post<PayPalAccessTokenResponse>(
                    `${this.baseUrl}/v1/oauth2/token`,
                    'grant_type=client_credentials',
                    {
                        headers: {
                            Authorization: `Basic ${credentials}`,
                            'Content-Type': 'application/x-www-form-urlencoded',
                        },
                    },
                ),
            );

            this.accessToken = response.data.access_token;
            this.tokenExpiresAt = Date.now() + response.data.expires_in * 1000;

            return this.accessToken;
        } catch (error)  {
            this.logger.error(
                'PayPal OAuth authentication failed',
                error instanceof Error ? error.stack : String(error),
            );
            throw new InternalServerErrorException(
                'Unable to authenticate with PayPal',
            );
        }
    }

    async createOrder( reference: string, amount: number, orderId: string, paymentId: string, ) {
        try {
            const accessToken = await this.getAccessToken();

            const response = await firstValueFrom(
                this.httpService.post<PayPalCreateOrderResponse>(
                    `${this.baseUrl}/v2/checkout/orders`,
                    {
                        intent: 'CAPTURE',
                        purchase_units: [
                            {
                                reference_id: orderId,
                                custom_id: paymentId,
                                invoice_id: reference,
                                description: `Litmart order ${orderId}`,
                                amount: {
                                    currency_code: 'USD',
                                    value: amount.toFixed(2),
                                },
                            },
                        ],
                        payment_source: {
                            paypal: {
                                experience_context: {
                                    return_url: `${this.returnUrl}?reference=${encodeURIComponent(reference)}`,
                                    cancel_url: `${this.cancelUrl}?reference=${encodeURIComponent(reference)}`,
                                    user_action: 'PAY_NOW',
                                    shipping_preference: 'NO_SHIPPING',
                                },
                            },
                        },
                    },
                    {
                        headers: {
                            Authorization: `Bearer ${accessToken}`,
                            'Content-Type': 'application/json',
                            Prefer: 'return=representation',
                            'PayPal-Request-Id': reference,
                        },
                    },
                ),
            );

            this.logger.log(
                `PayPal order created: ${JSON.stringify({
                    id: response.data.id,
                    status: response.data.status,
                    links: response.data.links.map((link) => ({
                        rel: link.rel,
                        method: link.method,
                    })),
                })}`,
            );

            const approvalUrl = response.data.links.find(
                (link) => link.rel === 'payer-action',
            )?.href;

            if (!approvalUrl) {
                throw new Error('PayPal approval URL was not returned');
            }

            return {
                paypalOrderId: response.data.id,
                approvalUrl,
            };
        } catch (error)  {
            if (axios.isAxiosError(error)) {
                this.logger.error(
                    'PayPal API response',
                    JSON.stringify(error.response?.data, null, 2),
                );
            }
                        this.logger.error(
                'PayPal order creation failed',
                error instanceof Error ? error.stack : String(error),
            );
            throw new InternalServerErrorException(
                'Unable to create PayPal checkout order',
            );
        }
    }

    async captureOrder(paypalOrderId: string): Promise<PayPalCaptureResponse> {
        try {
            const accessToken = await this.getAccessToken();

            this.logger.log(
                `Attempting PayPal capture for order: ${paypalOrderId}`,
            );

            const response = await firstValueFrom(
                this.httpService.post<PayPalCaptureResponse>(
                    `${this.baseUrl}/v2/checkout/orders/${paypalOrderId}/capture`,
                    {},
                    {
                        headers: {
                            Authorization: `Bearer ${accessToken}`,
                            'Content-Type': 'application/json',
                            Prefer: 'return=representation',
                            'PayPal-Request-Id': `${paypalOrderId}-capture`,
                        },
                    },
                ),
            );

            this.logger.log(
                `PayPal capture response status: ${response.data.status}`,
            );

            return response.data;
        } catch (error) {
            this.logger.error(
                'PayPal payment capture failed',
                error instanceof Error ? error.stack : String(error),
            );
            throw new InternalServerErrorException(
                'Unable to capture PayPal payment',
            );
        }
    }

    async getOrderDetails(
        paypalOrderId: string,
    ): Promise<PayPalCaptureResponse> {
        try {
            const accessToken = await this.getAccessToken();

            const response = await firstValueFrom(
                this.httpService.get<PayPalCaptureResponse>(
                    `${this.baseUrl}/v2/checkout/orders/${paypalOrderId}`,
                    {
                        headers: {
                            Authorization: `Bearer ${accessToken}`,
                            'Content-Type': 'application/json',
                        },
                    },
                ),
            );

            this.logger.log(
                `PayPal order details retrieved: ${response.data.status}`,
            );

            return response.data;
        } catch (error) {
            this.logger.error(
                'Failed to retrieve PayPal order details',
                error instanceof Error ? error.stack : String(error),
            );

            throw new InternalServerErrorException(
                'Unable to retrieve PayPal order details',
            );
        }
    }

    async testConnection() {
        const accessToken = await this.getAccessToken();

        return {
            message: 'PayPal Sandbox authentication successful',
            authenticated: Boolean(accessToken),
        };
    }
}