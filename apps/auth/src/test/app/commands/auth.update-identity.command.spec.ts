import { UpdateIdentityCommandPayload } from '../../../app/commands/auth.update-identity.command';

describe('UpdateIdentityCommandPayload', () => {
	it('leaves unsent fields undefined', () => {
		const payload = new UpdateIdentityCommandPayload({ identityId: 'i1' });
		expect(payload).toMatchObject({
			username: undefined,
			fullName: undefined,
			bio: undefined,
			avatarId: undefined,
			phoneNumber: undefined,
		});
	});

	it('clears a field with its setXNull flag or an empty string', () => {
		const payload = new UpdateIdentityCommandPayload({
			identityId: 'i1',
			fullName: '',
			setBioNull: true,
			bio: 'ignored',
			phoneNumber: '0900000000',
		});
		expect(payload).toMatchObject({ fullName: null, bio: null, phoneNumber: '0900000000' });
	});

	it('reads an empty username as unchanged', () => {
		expect(new UpdateIdentityCommandPayload({ identityId: 'i1', username: '' }).username).toBe(
			undefined,
		);
	});
});
