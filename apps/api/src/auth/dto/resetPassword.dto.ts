import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  Length,
  Matches,
  MinLength,
  MaxLength,
} from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({
      description: 'Token from reset password link',
      example: '2xncjdk22kkf5opdnfhrrr@gdj55',
      maxLength: 254,
  })
  @IsString()
  @IsNotEmpty()
  @Length(64, 64)
  @Matches(/^[a-f0-9]{64}$/i)
  token: string;

  @ApiProperty({
      description: 'Customers new password',
      example: 'StrongPass123!',
      minLength: 8,
      maxLength: 72,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword: string;
}