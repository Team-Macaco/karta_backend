import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  RESTAURANT_AUDIT_DECISIONS,
  RESTAURANT_AUDIT_MISSING_ITEMS,
  RestaurantAuditDecision,
  RestaurantAuditMissingItem,
} from '../../common/constants';

export class RestaurantAuditDecisionDto {
  @ApiProperty({ enum: RESTAURANT_AUDIT_DECISIONS })
  @IsIn(RESTAURANT_AUDIT_DECISIONS)
  decision: RestaurantAuditDecision;

  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;

  @ApiPropertyOptional({ enum: RESTAURANT_AUDIT_MISSING_ITEMS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(RESTAURANT_AUDIT_MISSING_ITEMS.length)
  @IsIn(RESTAURANT_AUDIT_MISSING_ITEMS, { each: true })
  missingItems?: RestaurantAuditMissingItem[];
}
