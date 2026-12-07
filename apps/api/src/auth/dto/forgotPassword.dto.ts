import { IsEmail, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordDto {
  @ApiProperty({
      description: 'Registered customer email address',
      example: 'customer@example.com',
      maxLength: 254,
  })
  @IsEmail()
  @MaxLength(254)
  email: string;
}