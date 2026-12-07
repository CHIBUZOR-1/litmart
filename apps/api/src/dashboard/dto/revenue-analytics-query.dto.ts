import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { IsValidDate } from '../../common/validators/is-valid-date.validator.js';

export enum RevenueGroupBy {
    DAY = 'day',
    WEEK = 'week',
    MONTH = 'month',
}

export class RevenueAnalyticsQueryDto {
    @IsOptional()
    @IsEnum(RevenueGroupBy)
    groupBy?: RevenueGroupBy = RevenueGroupBy.DAY;

    @IsOptional()
    @IsValidDate()
    startDate?: string;

    @IsOptional()
    @IsValidDate()
    endDate?: string;
}