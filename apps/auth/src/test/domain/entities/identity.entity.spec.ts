import { Credential } from '../../../domain/entities/credential.entity';
import { Identity } from '../../../domain/entities/identity.entity';
import { IdentityAvatarUpdatedEvent } from '../../../domain/events/identity-update.events';
import { LoginType } from '../../../enums/login-type.enum';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

const mailCred = () =>
	new Credential({
		id: 'mail',
		identifier: 'demo@lingriser.test',
		loginType: LoginType.Mail,
		secretHash: 'hash',
	});
const googleCred = () =>
	new Credential({ id: 'google', identifier: 'g-1', loginType: LoginType.Google });

const build = (isDemo: boolean) =>
	new Identity({
		id: 'i1',
		username: 'demo',
		phoneNumber: '0900000000',
		isDemo: isDemo,
		credentials: [mailCred(), googleCred()],
	});

describe('Identity demo guard', () => {
	it('defaults to a normal identity', () => {
		expect(new Identity({ username: 'u' }).isDemo).toBe(false);
	});

	describe('demo identity', () => {
		it.each([
			['change the password', (i: Identity) => i.updateCredential('mail', { secretHash: 'x' })],
			[
				'add a credential',
				(i: Identity) =>
					i.addCredential(new Credential({ identifier: 'x', loginType: LoginType.Google })),
			],
			['remove a credential', (i: Identity) => i.deleteCredential('google')],
			['change the username', (i: Identity) => i.updateDetails({ username: 'other' })],
			['change the phone number', (i: Identity) => i.updateDetails({ phoneNumber: '0911111111' })],
			['clear the phone number', (i: Identity) => i.updateDetails({ phoneNumber: null })],
		])("can't %s", (_, act) => {
			const identity = build(true);
			expect(() => act(identity)).toThrow(ForbiddenException);
			expect(identity.credentials.map(c => c.id)).toEqual(['mail', 'google']);
			expect(identity.credentials[0].secretHash).toBe('hash');
			expect(identity.username).toBe('demo');
			expect(identity.phoneNumber).toBe('0900000000');
			expect(identity.getUncommittedEvents()).toHaveLength(0);
		});

		it('can still edit fullName, bio and avatar (and re-send its own username/phone)', () => {
			const identity = build(true);
			identity.updateDetails({
				fullName: 'Tester',
				bio: 'hi',
				avatarFileId: 'f1',
				username: 'demo',
				phoneNumber: '0900000000',
			});
			expect(identity.fullName).toBe('Tester');
			expect(identity.bio).toBe('hi');
			expect(identity.avatarFileId).toBe('f1');
		});
	});

	it('leaves a normal identity unaffected', () => {
		const identity = build(false);
		identity.updateDetails({ username: 'other', phoneNumber: '0911111111' });
		identity.deleteCredential('google');
		identity.addCredential(new Credential({ identifier: 'g-9', loginType: LoginType.Google }));
		identity.updateCredential('mail', { identifier: 'new@y.z' });
		expect(identity.username).toBe('other');
		expect(identity.phoneNumber).toBe('0911111111');
		expect(identity.credentials.map(c => c.identifier)).toEqual(['new@y.z', 'g-9']);
	});
});

describe('Identity.addCredential', () => {
	it('allows one sign-in method per type', () => {
		const identity = new Identity({ id: 'i2', username: 'u', credentials: [googleCred()] });
		expect(() =>
			identity.addCredential(new Credential({ identifier: 'g-2', loginType: LoginType.Google })),
		).toThrow(ConflictException);
		expect(identity.credentials).toHaveLength(1);
		identity.addCredential(mailCred());
		expect(identity.credentials.map(c => c.loginType)).toEqual([LoginType.Google, LoginType.Mail]);
	});
});

describe('Identity.deleteCredential', () => {
	it('refuses to remove the last credential with 409, not 405', () => {
		const identity = new Identity({ id: 'i3', username: 'u', credentials: [googleCred()] });
		expect(() => identity.deleteCredential('google')).toThrow(ConflictException);
		expect(identity.credentials).toHaveLength(1);
	});
});

describe('Identity.updateDetails partial update', () => {
	it('leaves undefined fields as they are and clears null ones', () => {
		const identity = new Identity({ username: 'u', fullName: 'F', bio: 'B' });
		identity.updateDetails({ bio: null });
		expect(identity).toMatchObject({ username: 'u', fullName: 'F', bio: null });
	});

	it.each(['', '  '])('refuses a blank new username %p', username => {
		const identity = new Identity({ username: 'u' });
		expect(() => identity.updateDetails({ username: username })).toThrow(BadRequestException);
		expect(identity.username).toBe('u');
	});

	it('raises the avatar event only when the avatar actually changes', () => {
		const identity = new Identity({ username: 'u', avatarFileId: 'f1' });
		identity.updateDetails({ avatarFileId: 'f1', fullName: 'x' });
		expect(identity.getUncommittedEvents()).toHaveLength(0);
		identity.updateDetails({ avatarFileId: null });
		expect(identity.getUncommittedEvents()).toEqual([
			new IdentityAvatarUpdatedEvent({ identityId: identity.id, avatarFileId: null }),
		]);
	});
});
