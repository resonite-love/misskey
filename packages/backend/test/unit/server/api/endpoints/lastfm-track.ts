/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import LastFmTrackEndpoint from '@/server/api/endpoints/lastfm/track.js';
import type { NowPlayingService } from '@/core/NowPlayingService.js';

describe('lastfm/track', () => {
	test('returns public track metadata', async () => {
		const track = { title: 'Song', artist: 'Artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' };
		const getTrackInfo = vi.fn().mockResolvedValue(track);
		const endpoint = new LastFmTrackEndpoint({ getTrackInfo } as unknown as NowPlayingService);
		expect(await endpoint.exec({ artist: 'Artist', title: 'Song' }, null, null)).toEqual(track);
		expect(getTrackInfo).toHaveBeenCalledWith('Artist', 'Song');
	});

	test.each([{ artist: '', title: 'Song' }, { artist: 'Artist', title: ' ' }, { artist: 'a'.repeat(1001), title: 'Song' }])('rejects invalid names before contacting Last.fm', async params => {
		const getTrackInfo = vi.fn();
		const endpoint = new LastFmTrackEndpoint({ getTrackInfo } as unknown as NowPlayingService);
		await expect(endpoint.exec(params, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(getTrackInfo).not.toHaveBeenCalled();
	});
});
