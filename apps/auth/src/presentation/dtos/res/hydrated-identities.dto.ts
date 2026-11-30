import { auth } from '@server/generated';
import { ImageVariantDto } from '@server/utils';
import { Expose, Type } from 'class-transformer';

export class HydratedIdentityDto implements auth.HydratedIdentities_HydratedIdentity {
	@Expose()
	avatarUrl?: string;

	@Expose()
	@Type(() => ImageVariantDto)
	avatarVariants!: ImageVariantDto[];

	@Expose()
	bio?: string;

	@Expose()
	fullName?: string;

	@Expose()
	id!: string;

	@Expose()
	username!: string;

	@Expose()
	phoneNumber?: string;

	@Expose()
	roles!: string[];

	@Expose()
	isDemo!: boolean;
}

export class HydratedIdentitiesDto implements auth.HydratedIdentities {
	@Expose()
	@Type(() => HydratedIdentityDto)
	identities!: HydratedIdentityDto[];
}
