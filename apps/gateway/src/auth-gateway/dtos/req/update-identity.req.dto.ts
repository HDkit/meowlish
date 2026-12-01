import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/**
 * Loose on purpose: an existing username from before the charset rule (or Google's 36-character
 * UUID fallback) must still be accepted when re-sent unchanged. auth applies the rule
 * (USERNAME_PATTERN) only when the username actually changes.
 */
const LEGACY_USERNAME_MAX_LENGTH = 50;

export class UpdateIdentityDto {
	@IsOptional()
	@IsString()
	@MaxLength(LEGACY_USERNAME_MAX_LENGTH)
	@ApiPropertyOptional({
		maxLength: LEGACY_USERNAME_MAX_LENGTH,
		description:
			'Empty leaves the username unchanged; whitespace-only is refused. A new username must be 3-30 lowercase letters, digits, ".", "_" or "-" (400 otherwise); re-sending the current one is always accepted.',
	})
	@Matches(/^$|\S/, { message: 'username must not be blank' })
	username?: string;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional({
		type: String,
		nullable: true,
		description: '`null` or an empty string clears it',
	})
	fullName?: string | null;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional({
		type: String,
		nullable: true,
		description: '`null` or an empty string clears it',
	})
	bio?: string | null;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional({
		type: String,
		nullable: true,
		description: '`null` or an empty string clears it',
	})
	avatarId?: string | null;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional({
		type: String,
		nullable: true,
		description: '`null` or an empty string clears it',
	})
	phoneNumber?: string | null;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"fullName": null` instead' })
	setFullNameNull?: boolean;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"bio": null` instead' })
	setBioNull?: boolean;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"avatarId": null` instead' })
	setAvatarIdNull?: boolean;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"phoneNumber": null` instead' })
	setPhoneNumberNull?: boolean;
}
