
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';

type FlutterwaveCheckoutResponse = {
    status: string;
    message: string;
    data?: {
        link: string;
    };
};

export type FlutterwaveVerifyResponse = {
    status: string;
    message: string;
    data: {
        id: number;
        tx_ref: string;
        amount: number;
        currency: string;
        status: string;
        meta?: {
            orderId?: string;
            paymentId?: string;
        } | null;
        charged_amount?: number;
        created_at?: string;
    };
};

@Injectable()
export class FlutterwaveService {
    private readonly secretKey: string;
    private readonly baseUrl: string;

    constructor(
        private readonly configService: ConfigService,
        private readonly httpService: HttpService,
    ) {
        this.secretKey = this.configService.getOrThrow<string>(
            'FLUTTERWAVE_SECRET_KEY',
        );

        this.baseUrl = this.configService.getOrThrow<string>(
            'FLUTTERWAVE_BASE_URL',
        );
    }

    async initializeCheckout(data: {
        reference: string;
        amount: number;
        currency: string;
        email: string;
        redirectUrl: string;
        orderId: string;
        paymentId: string;
    }) {
        const response =
            await this.httpService.axiosRef.post<FlutterwaveCheckoutResponse>(
                `${this.baseUrl}/payments`,
                {
                    tx_ref: data.reference,
                    amount: data.amount,
                    currency: data.currency,
                    redirect_url: data.redirectUrl,
                    customer: {
                        email: data.email,
                    },
                    meta: {
                        orderId: data.orderId,
                        paymentId: data.paymentId,
                    },
                    customizations: {
                        title: 'Litmart Payment',
                        description: 'Payment for your Litmart order',
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.secretKey}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

        if (
            response.data.status !== 'success' ||
            !response.data.data?.link
        ) {
            throw new Error(
                response.data.message || 'Flutterwave initialization failed',
            );
        }

        return response.data.data.link;
    }

    async verifyTransaction(transactionId: string) {
        const response =
            await this.httpService.axiosRef.get<FlutterwaveVerifyResponse>(
                `${this.baseUrl}/transactions/${encodeURIComponent(transactionId)}/verify`,
                {
                    headers: {
                        Authorization: `Bearer ${this.secretKey}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

        if (
            response.data.status !== 'success' ||
            !response.data.data
        ) {
            throw new Error(
                response.data.message || 'Flutterwave verification failed',
            );
        }

        return response.data.data;
    }
}
