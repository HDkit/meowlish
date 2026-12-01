import { Command } from '@server/utils';

export class UpdateIdentityCommandPayload {
	public readonly identityId: string;
	public readonly username?: string;
	public readonly fullName?: string | null;
	public readonly bio?: string | null;
	public readonly avatarId?: string | null;
	public readonly phoneNumber?: string | null;
	setFullNameNull?: boolean;
	setBioNull?: boolean;
	setAvatarIdNull?: boolean;
	setPhoneNumberNull?: boolean;

	constructor(constructorOptions: {
		identityId: string;
		username?: string;
		fullName?: string;
		bio?: string;
		avatarId?: string;
		phoneNumber?: string;
		setFullNameNull?: boolean;
		setBioNull?: boolean;
		setAvatarIdNull?: boolean;
		setPhoneNumberNull?: boolean;
	}) {
		this.identityId = constructorOptions.identityId;
		// An empty username leaves it unchanged (documented on the gateway route).
		this.username = constructorOptions.username || undefined;
		this.fullName = clearable(constructorOptions.fullName, constructorOptions.setFullNameNull);
		this.bio = clearable(constructorOptions.bio, constructorOptions.setBioNull);
		this.avatarId = clearable(constructorOptions.avatarId, constructorOptions.setAvatarIdNull);
		this.phoneNumber = clearable(
			constructorOptions.phoneNumber,
			constructorOptions.setPhoneNumberNull,
		);
	}
}

/** The `setXNull` flag or an empty string clears the field; undefined leaves it unchanged. */
function clearable(
	value: string | undefined,
	setNull: boolean | undefined,
): string | null | undefined {
	if (setNull || value === '') return null;
	return value;
}

export class UpdateIdentityCommand extends Command<UpdateIdentityCommandPayload> {}
