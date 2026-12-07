import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { ReviewsQueryDto } from './reviews-query.dto.js';

export class AdminReviewsQueryDto extends ReviewsQueryDto {
    @IsOptional()
    @Transform(({ value }) =>
        value === 'true' ? true : value === 'false' ? false : value,
    )
    @IsBoolean()
    isApproved?: boolean;
}