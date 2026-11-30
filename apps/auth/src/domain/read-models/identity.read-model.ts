/** A resized copy of an avatar image (made by file-service). */
export type ImageVariantReadModel = {
	width: number;
	url: string;
};

export type IdentityReadModel = {
	id: string;
	username: string;
	fullName?: string;
	bio?: string;
	avatarUrl?: string;
	/** Resized copies of the avatar, narrowest first; empty when there are none. */
	avatarVariants: ImageVariantReadModel[];
	phoneNumber?: string;
	isLocked: boolean;
	permissions: string[];
	roles: string[];
};

export type HydratedIdentityReadModel = Omit<IdentityReadModel, 'permissions' | 'isLocked'> & {
	phoneNumber?: string;
	isDemo: boolean;
};
