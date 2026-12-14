// src/payments/payments.module.ts
import { Module } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { PaymentsController } from './payments.controller.js';
import { AuthModule } from '../auth/auth.module.js';
import { HttpModule } from '@nestjs/axios';
import { OrdersModule } from '../orders/orders.module.js';
import { FlutterwaveService } from './providers/flutterwave.service.js';
import { PayPalService } from './providers/paypal.service.js';

@Module({
  imports: [
    AuthModule,
    OrdersModule,
    HttpModule.register({
        timeout: 10000,
        maxRedirects: 0,
    }),
  ],
  providers: [PaymentsService, FlutterwaveService, PayPalService],
  controllers: [PaymentsController]
})
export class PaymentsModule {}
