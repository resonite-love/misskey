/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { In, IsNull } from 'typeorm';
import NowPlayingEndpoint from '@/server/api/endpoints/users/now-playing.js';
import type { NowPlayingService } from '@/core/NowPlayingService.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';

const track = { title: 'Test song', artist: 'Test artist', url: 'https://www.last.fm/music/test' };

function endpoint(requireSigninToViewContents = false) {
	const findBy = vi.fn().mockResolvedValue([{ id: 'alice', lastFmUsername: 'private-account-name', requireSigninToViewContents }]);
	const getTrack = vi.fn().mockResolvedValue(track);
	return {
		findBy, getTrack,
		instance: new NowPlayingEndpoint({ findBy } as unknown as UsersRepository, { getTrack } as unknown as NowPlayingService),
	};
}

describe('users/now-playing', () => {
	test('queries only opted-in, active local users and never returns their Last.fm username', async () => {
		const { instance, findBy, getTrack } = endpoint();
		expect(await instance.exec({ userIds: ['alice', 'unknown'] }, null, null)).toEqual([
			{ userId: 'alice', track }, { userId: 'unknown', track: null },
		]);
		expect(findBy).toHaveBeenCalledWith({
			id: In(['alice', 'unknown']), host: IsNull(), showNowPlaying: true, isSuspended: false, isDeleted: false,
		});
		expect(getTrack).toHaveBeenCalledExactlyOnceWith('private-account-name');
	});

	test('respects sign-in-only profiles', async () => {
		const { instance, getTrack } = endpoint(true);
		expect(await instance.exec({ userIds: ['alice'] }, null, null)).toEqual([{ userId: 'alice', track: null }]);
		expect(getTrack).not.toHaveBeenCalled();
		expect(await instance.exec({ userIds: ['alice'] }, { id: 'viewer' } as MiLocalUser, null)).toEqual([{ userId: 'alice', track }]);
	});

	test.each([[], ['alice', 'alice'], Array.from({ length: 41 }, (_, i) => `user${i}`), ['invalid/id']])('rejects an invalid or unbounded request: %j', async userIds => {
		const { instance, findBy, getTrack } = endpoint();
		await expect(instance.exec({ userIds }, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(findBy).not.toHaveBeenCalled();
		expect(getTrack).not.toHaveBeenCalled();
	});
});
