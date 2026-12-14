import { IsString, IsNotEmpty, IsOptional } from 'class-validator';

export class VerifyPaymentDto {
    @IsString()
    @IsNotEmpty()
    reference: string;

    @IsOptional()
    @IsString()
    @IsNotEmpty()
    transactionId?: string;
}