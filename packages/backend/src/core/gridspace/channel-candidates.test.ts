/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import type { MiLocalUser } from '@/models/User.js';
import { GridspaceChannelAuthService } from './GridspaceChannelAuthService.js';
import { GridspacePlacementService } from './GridspacePlacementService.js';
import { GridspaceLinkError } from './GridspaceLinkService.js';

const grant = { accessToken: 'test-token', linkId: 'link', localUserId: 'viewer', generation: 1 };
const viewer = { id: 'viewer' } as MiLocalUser;

function fixture() {
	const check = vi.fn(async () => {});
	const auth = { isClient: true, assertSource: vi.fn(), destination: vi.fn(async () => ({ credential: grant, check })) };
	const links = { authorizePrivate: vi.fn(async () => ({ initiator: false, peerUserId: viewer.id, localUserId: 'linked' })) };
	const call = vi.fn(async () => ({ enabled: true, channels: [], origin: 'https://peer.example' }));
	const service = Object.assign(Object.create(GridspacePlacementService.prototype), {
		peer: { peerOrigin: 'https://peer.example' }, peerEnabled: async () => true, hasPeerCapability: async () => true,
		currentActorCredential: async () => ({ actorId: viewer.id }), capabilities: vi.fn(async () => ({ linkedPreferences: true })),
		modules: { get: (type: unknown) => type === GridspaceChannelAuthService ? auth : links }, call,
	}) as GridspacePlacementService;
	return { service, auth, links, call, check };
}

test.each(['favorite', 'favorites', 'following'] as const)('sends an authenticated link for %s without changing the posting actor', async list => {
	const f = fixture();
	await f.service.channels(viewer, { list });
	expect(f.call).toHaveBeenCalledWith('channels', { list, actorId: viewer.id, linkedAccount: grant });
	expect(f.check).toHaveBeenCalledOnce();
});

test('unlinked accounts and older peers retain independent channel selection', async () => {
	const f = fixture();
	f.auth.destination.mockResolvedValueOnce({ credential: { channelActorId: viewer.id }, check: f.check } as never);
	await f.service.channels(viewer, { list: 'favorite' });
	expect(f.call).toHaveBeenLastCalledWith('channels', { list: 'favorite', actorId: viewer.id });
	f.service['capabilities'] = vi.fn(async () => ({ linkedPreferences: false })) as never;
	await f.service.channels(viewer, { list: 'following' });
	expect(f.call).toHaveBeenLastCalledWith('channels', { list: 'following', actorId: viewer.id });
	expect(f.auth.destination).toHaveBeenCalledTimes(1);
});

test('ordinary search and per-channel lookups never send linked-account credentials', async () => {
	const f = fixture();
	for (const input of [{ list: 'search' as const }, { list: 'owned' as const }, { channelId: 'channel' }]) {
		await f.service.channels(viewer, input);
		expect(f.call).toHaveBeenLastCalledWith('channels', { ...input, actorId: viewer.id });
	}
	expect(f.auth.destination).not.toHaveBeenCalled();
});

test('absent grants fall back to current-actor preferences; revoked in-flight links are not returned', async () => {
	const f = fixture();
	f.auth.destination.mockRejectedValueOnce(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
	await f.service.channels(viewer, { list: 'following' });
	expect(f.call).toHaveBeenLastCalledWith('channels', { list: 'following', actorId: viewer.id });
	f.check.mockRejectedValueOnce(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
	await expect(f.service.channels(viewer, { list: 'favorite' })).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
});

test('candidate links are bound to the actor, source role, and preference-list purpose', async () => {
	const f = fixture();
	const input = { actorId: viewer.id, list: 'favorite' as const, linkedAccount: grant };
	for (const invalid of [{ ...input, actorId: 'other' }, { ...input, channelId: 'channel' }, { ...input, list: 'search' as const }]) {
		await expect(f.service['candidateLinkedUser'](invalid)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
	}
	expect(f.links.authorizePrivate).not.toHaveBeenCalled();
	f.auth.assertSource.mockImplementationOnce(() => { throw new GridspaceLinkError('AUTHORIZATION_REVOKED'); });
	await expect(f.service['candidateLinkedUser'](input)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
	for (const link of [{ initiator: true, peerUserId: viewer.id, localUserId: 'linked' }, { initiator: false, peerUserId: 'other', localUserId: 'linked' }]) {
		f.links.authorizePrivate.mockResolvedValueOnce(link);
		await expect(f.service['candidateLinkedUser'](input)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
	}
	expect(await f.service['candidateLinkedUser'](input)).toBe('linked');
});
