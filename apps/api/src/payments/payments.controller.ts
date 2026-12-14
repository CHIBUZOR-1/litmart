// src/payments/payments.controller.ts
import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import type { Request } from 'express';
import type { RawBodyRequest } from '@nestjs/common';
import { AccessGuard } from '../auth/guards/access.guard.js';
import { InitializePaymentDto } from './dto/initializePayment.dto.js';
import { VerifyPaymentDto } from './dto/verifyPayment.dto.js';
import { Public } from '../auth/decorators/public.decorator.js';

type AuthenticatedRequest = Request & {
    user: {
        sub: string;
    };
};

@Controller('payments')
@UseGuards(AccessGuard)
export class PaymentsController {
    constructor(private readonly paymentsService: PaymentsService) {}

    @Post('initialize')
    initializePayment(
        @Req() req: AuthenticatedRequest,
        @Body() dto: InitializePaymentDto,
    ) {
        return this.paymentsService.initializePayment(req.user.sub, dto);
    }

    @Post('verify')
    verifyPayment(
        @Req() req: AuthenticatedRequest,
        @Body() dto: VerifyPaymentDto,
    ) {
        return this.paymentsService.verifyPayment( req.user.sub, dto.reference, dto.transactionId, );
    }

    @Get(':reference/status')
    async getPaymentStatus(
        @Req() req: AuthenticatedRequest,
        @Param('reference') reference: string,
    ) {
        return this.paymentsService.getPaymentStatus(
            req.user.sub,
            reference,
        );
    }

    @Post('webhook')
    @Public()
    @HttpCode(HttpStatus.OK)
    async handleWebhook(
        @Req() req: RawBodyRequest<Request>,
        @Headers('x-paystack-signature') signature: string,
    ) {
        return this.paymentsService.handleWebhook(
            req.rawBody,
            signature,
        );
    }

    @Post('flutterwave/webhook')
    @Public()
    @HttpCode(HttpStatus.OK)
    async handleFlutterwaveWebhook(
        @Headers('verif-hash') signature: string,
        @Body() payload: Record<string, unknown>,
    ) {
        return this.paymentsService.handleFlutterwaveWebhook(
            signature,
            payload,
        );
    }

    @Get('paypal/test-connection')
    async testPayPalConnection() {
       return this.paymentsService.testPayPalConnection();
    }
}
