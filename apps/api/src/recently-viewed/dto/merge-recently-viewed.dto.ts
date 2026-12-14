import {
    ArrayMaxSize,
    ArrayNotEmpty,
    IsArray,
    IsDateString,
    IsUUID,
    ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class RecentlyViewedItemDto {
    @IsUUID()
    productId: string;

    @IsDateString()
    viewedAt: string;
}

export class MergeRecentlyViewedDto {
    @IsArray()
    @ArrayMaxSize(20)
    @ValidateNested({ each: true })
    @Type(() => RecentlyViewedItemDto)
    items: RecentlyViewedItemDto[];
}