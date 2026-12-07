import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class ResendVerificationDto {
  @ApiProperty({
      description: 'Registered customer email address',
      example: 'customer@example.com',
      maxLength: 254,
  })
  @IsEmail()
  @MaxLength(254)
  email: string;
}