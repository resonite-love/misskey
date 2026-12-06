/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import ListeningEndpoint from '@/server/api/endpoints/users/listening.js';
import type { NowPlayingService } from '@/core/NowPlayingService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { QueryService } from '@/core/QueryService.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';

const track = { title: 'Song', artist: 'Artist', url: 'https://www.last.fm/music/test' };
function endpoint() {
	const query = { where: vi.fn(), andWhere: vi.fn(), orderBy: vi.fn(), addOrderBy: vi.fn(), limit: vi.fn(), getMany: vi.fn() };
	for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'limit'] as const) query[method].mockReturnValue(query);
	query.getMany.mockResolvedValue(Array.from({ length: 15 }, (_, i) => ({ id: `user${i}`, lastFmUsername: `lastfm${i}` })));
	const pack = vi.fn().mockImplementation(async user => ({ id: user.id, username: user.id }));
	const getTrack = vi.fn().mockImplementation(async username => username === 'lastfm0' ? null : track);
	const rules = { generateMutedUserQueryForUsers: vi.fn(), generateBlockQueryForUsers: vi.fn() };
	return {
		query, rules,
		instance: new ListeningEndpoint(
			{ createQueryBuilder: () => query } as unknown as UsersRepository,
			{ getTrack } as unknown as NowPlayingService,
			{ pack } as unknown as UserEntityService,
			rules as unknown as QueryService,
		),
	};
}

describe('users/listening', () => {
	test('returns only currently playing users, with a default limit and no Last.fm account identifiers', async () => {
		const { instance, query } = endpoint();
		const result = await instance.exec({}, null, null);
		expect(result).toHaveLength(10);
		expect(result[0]).toEqual({ user: { id: 'user1', username: 'user1' }, track });
		expect(JSON.stringify(result)).not.toContain('lastfm');
		expect(query.limit).toHaveBeenCalledWith(40);
		expect(query.andWhere).toHaveBeenCalledWith('user.isExplorable = TRUE');
		expect(query.andWhere).toHaveBeenCalledWith('user.showNowPlaying = TRUE');
		expect(query.andWhere).toHaveBeenCalledWith('user.requireSigninToViewContents = FALSE');
	});

	test('applies mute and bidirectional block rules for signed-in viewers', async () => {
		const { instance, rules, query } = endpoint();
		const viewer = { id: 'viewer' } as MiLocalUser;
		expect(await instance.exec({ limit: 1 }, viewer, null)).toHaveLength(1);
		expect(rules.generateMutedUserQueryForUsers).toHaveBeenCalledWith(query, viewer);
		expect(rules.generateBlockQueryForUsers).toHaveBeenCalledWith(query, viewer);
		expect(query.andWhere).not.toHaveBeenCalledWith('user.requireSigninToViewContents = FALSE');
	});

	test.each([0, 21, 1.5])('rejects an invalid limit %s', async limit => {
		const { instance, query } = endpoint();
		await expect(instance.exec({ limit }, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(query.getMany).not.toHaveBeenCalled();
	});
});
