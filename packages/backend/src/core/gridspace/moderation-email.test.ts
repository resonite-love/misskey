/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { IsNull } from 'typeorm';
import type { Config } from '@/config.js';
import type { UsersRepository, UserProfilesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import type { RoleService } from '@/core/RoleService.js';
import { GridspaceModerationService } from './GridspaceModerationService.js';
import { requestGridspacePeer } from './peer-client.js';
import { parseModerationEmail } from './moderation-email-protocol.js';

vi.mock('./peer-client.js', () => ({ requestGridspacePeer: vi.fn() }));
const requestPeer = vi.mocked(requestGridspacePeer);
const viewer = { id: 'moderator', host: null, isSuspended: false } as MiUser;
const target = { id: 'remote', username: 'Alice', host: 'r.example' } as MiUser;
const email = { email: 'alice@example.test', emailVerified: true };

function fixture(enabled = true) {
	const config = { url: 'https://g.example', gridspace: { enabled, communityId: 'test', peerUrl: 'https://r.example', keyId: 'test', secretEnv: 'GRIDSPACE_EMAIL_TEST_KEY' } } as Config;
	const users = mockDeep<UsersRepository>();
	const profiles = mockDeep<UserProfilesRepository>();
	const roles = mockDeep<RoleService>();
	roles.isModerator.mockResolvedValue(true);
	roles.isAdministrator.mockResolvedValue(false);
	users.findOneBy.mockResolvedValue({ id: 'local-alice', host: null } as MiUser);
	profiles.findOne.mockResolvedValue({ ...email, password: 'must-not-leak' } as never);
	return { service: new GridspaceModerationService(config, users, profiles, roles), users, profiles, roles };
}

beforeEach(() => {
	vi.stubEnv('GRIDSPACE_EMAIL_TEST_KEY', Buffer.alloc(32, 1).toString('base64'));
	requestPeer.mockReset().mockResolvedValue(email);
});
afterEach(() => vi.unstubAllEnvs());

describe('paired moderation email', () => {
	test('fetches only email fields from the configured peer with a bounded deadline', async () => {
		const f = fixture();
		requestPeer.mockResolvedValue({ ...email, password: 'must-not-leak' });
		expect(await f.service.remoteEmail(target, viewer)).toEqual(email);
		expect(requestPeer).toHaveBeenCalledWith(expect.objectContaining({ peerOrigin: 'https://r.example' }), '/gridspace/v1/admin/user-email',
			{ username: 'Alice', requesterIsAdministrator: false }, 8192, expect.any(Number));
		expect(requestPeer.mock.calls[0][4]).toBeLessThanOrEqual(Date.now() + 3000);
		expect(f.profiles.save).not.toHaveBeenCalled();
		expect(f.profiles.update).not.toHaveBeenCalled();
	});
	test('derives the administrator assertion from the authenticated local viewer', async () => {
		const f = fixture(); f.roles.isAdministrator.mockResolvedValue(true);
		await f.service.remoteEmail(target, viewer);
		expect(requestPeer.mock.calls[0][2]).toEqual({ username: 'Alice', requesterIsAdministrator: true });
		expect(f.roles.isAdministrator).toHaveBeenCalledWith(viewer);
	});
	test('never contacts a peer for local or unrelated remote accounts or a disabled bridge', async () => {
		const f = fixture();
		for (const host of [null, 'elsewhere.example', 'r.example.attacker.test']) {
			expect(await f.service.remoteEmail({ ...target, host }, viewer)).toBeNull();
		}
		expect(await fixture(false).service.remoteEmail(target, viewer)).toBeNull();
		expect(requestPeer).not.toHaveBeenCalled();
	});
	test('ordinary, remote and suspended viewers cannot retrieve a peer email', async () => {
		const f = fixture(); f.roles.isModerator.mockResolvedValue(false);
		expect(await f.service.remoteEmail(target, viewer)).toBeNull();
		f.roles.isModerator.mockResolvedValue(true);
		expect(await f.service.remoteEmail(target, { ...viewer, host: 'r.example' })).toBeNull();
		expect(await f.service.remoteEmail(target, { ...viewer, isSuspended: true })).toBeNull();
		expect(requestPeer).not.toHaveBeenCalled();
	});
	test('an unavailable or older peer does not break the moderation screen', async () => {
		requestPeer.mockRejectedValue(new Error('peer unavailable'));
		expect(await fixture().service.remoteEmail(target, viewer)).toBeNull();
	});
	test.each([{}, { email: 42, emailVerified: true }, { email: 'x', emailVerified: 'true' }, { email: 'x'.repeat(4097), emailVerified: false }])('ignores a malformed response: %j', async response => {
		requestPeer.mockResolvedValue(response);
		expect(await fixture().service.remoteEmail(target, viewer)).toBeNull();
	});
	test('exports only local email and verification status, including suspended targets', async () => {
		const f = fixture(); f.users.findOneBy.mockResolvedValue({ id: 'local-alice', host: null, isSuspended: true } as MiUser);
		expect(await f.service.peerEmail({ username: 'Alice', requesterIsAdministrator: false })).toEqual(email);
		expect(f.users.findOneBy).toHaveBeenCalledWith({ usernameLower: 'alice', host: IsNull() });
		expect(f.profiles.findOne).toHaveBeenCalledWith({ where: { userId: 'local-alice' }, select: { email: true, emailVerified: true } });
	});
	test('preserves administrator privacy from peer moderators', async () => {
		const f = fixture(); f.roles.isAdministrator.mockResolvedValue(true);
		expect(await f.service.peerEmail({ username: 'Alice', requesterIsAdministrator: false })).toEqual({ email: null, emailVerified: false });
		expect(f.profiles.findOne).not.toHaveBeenCalled();
		expect(await f.service.peerEmail({ username: 'Alice', requesterIsAdministrator: true })).toEqual(email);
	});
	test('missing users, missing profiles and disabled sharing disclose no email', async () => {
		const f = fixture(); f.users.findOneBy.mockResolvedValue(null);
		const input = { username: 'Alice', requesterIsAdministrator: false };
		expect(await f.service.peerEmail(input)).toEqual({ email: null, emailVerified: false });
		expect(f.profiles.findOne).not.toHaveBeenCalled();
		const missing = fixture(); missing.profiles.findOne.mockResolvedValue(null);
		expect(await missing.service.peerEmail(input)).toEqual({ email: null, emailVerified: false });
		const disabled = fixture(false);
		expect(await disabled.service.peerEmail(input)).toEqual({ email: null, emailVerified: false });
		expect(disabled.users.findOneBy).not.toHaveBeenCalled();
	});
	test('accepts an absent or unverified email without inventing verification', () => {
		expect(parseModerationEmail({ email: null, emailVerified: false })).toEqual({ email: null, emailVerified: false });
		expect(parseModerationEmail({ ...email, emailVerified: false })).toEqual({ ...email, emailVerified: false });
	});
});
