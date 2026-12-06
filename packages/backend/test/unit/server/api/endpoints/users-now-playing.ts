/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import NowPlayingEndpoint from '@/server/api/endpoints/users/now-playing.js';
import type { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import type { MiLocalUser } from '@/models/User.js';

function endpoint() {
	const tracks = vi.fn().mockResolvedValue([]);
	return { tracks, instance: new NowPlayingEndpoint({ tracks } as unknown as GridspaceNowPlayingService) };
}

describe('users/now-playing', () => {
	test('accepts local, mirrored and synthetic peer IDs and forwards the authenticated viewer', async () => {
		const { instance, tracks } = endpoint();
		const viewer = { id: 'viewer' } as MiLocalUser;
		await instance.exec({ userIds: ['alice', 'mirror', 'gridspace:source'] }, viewer, null);
		expect(tracks).toHaveBeenCalledExactlyOnceWith(['alice', 'mirror', 'gridspace:source'], viewer);
	});

	test.each([[], ['alice', 'alice'], Array.from({ length: 41 }, (_, i) => `user${i}`), ['invalid/id'], ['gridspace:'], ['other:source']])('rejects an invalid or unbounded request: %j', async userIds => {
		const { instance, tracks } = endpoint();
		await expect(instance.exec({ userIds }, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(tracks).not.toHaveBeenCalled();
	});
});
