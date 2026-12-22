import {
    ArrayMaxSize,
    ArrayUnique,
    IsArray,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateTagDto {
    @ApiProperty({ description: 'Tên tag', example: 'Tết' })
    @IsString()
    @IsNotEmpty()
    name: string;

    @ApiProperty({ description: 'Slug của tag', example: 'tet' })
    @IsString()
    @IsNotEmpty()
    slug: string;

    @ApiProperty({ description: 'Mô tả tag', required: false })
    @IsString()
    @IsOptional()
    description?: string;

    @ApiProperty({
        description: 'Giải thích nghĩa của tag cho AI, không hiển thị công khai',
        required: false,
        maxLength: 500,
    })
    @IsString()
    @MaxLength(500)
    @IsOptional()
    aiMeaning?: string;

    @ApiProperty({
        description: 'Các tag AI không được gợi ý cùng tag này',
        required: false,
        type: [String],
    })
    @IsArray()
    @ArrayUnique()
    @ArrayMaxSize(500)
    @IsUUID('all', { each: true })
    @IsOptional()
    excludedTagIds?: string[];
}
