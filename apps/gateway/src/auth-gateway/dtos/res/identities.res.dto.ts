import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ImageVariantDto } from '@server/utils';
import { Expose, Type } from 'class-transformer';

class IdentityDto {
	@Expose()
	@ApiPropertyOptional()
	avatarUrl?: string;

	@Expose()
	@Type(() => ImageVariantDto)
	@ApiPropertyOptional({
		type: () => [ImageVariantDto],
		description: 'Resized copies of the avatar, narrowest first; use as srcset',
	})
	avatarVariants?: ImageVariantDto[];

	@Expose()
	@ApiPropertyOptional()
	bio?: string;

	@Expose()
	@ApiPropertyOptional()
	fullName?: string;

	@Expose()
	@ApiProperty()
	id!: string;

	@Expose()
	@ApiProperty({ type: [String] })
	permissions!: string[];

	@Expose()
	@ApiProperty({ type: () => [String] })
	roles!: string[];

	@Expose()
	@ApiProperty()
	username!: string;

	@Expose()
	@ApiPropertyOptional()
	phoneNumber?: string;

	@Expose()
	@ApiProperty()
	isLocked!: boolean;
}

export class IdentitiesDto {
	@Expose()
	@Type(() => IdentityDto)
	@ApiProperty({ type: () => [IdentityDto] })
	identities!: IdentityDto[];

	@Expose()
	@ApiProperty()
	nextCursor!: string;

	@Expose()
	@ApiProperty()
	prevCursor!: string;
}
