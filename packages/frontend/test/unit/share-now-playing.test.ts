/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, expect, test, vi } from 'vitest';
import { shareNowPlaying } from '@/utility/share-now-playing.js';
import { uploadFile } from '@/utility/drive.js';
import * as os from '@/os.js';

vi.mock('@/os.js', () => ({ post: vi.fn() }));
vi.mock('@/utility/drive.js', () => ({ uploadFile: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

test('shares only the Last.fm URL, without downloading or uploading artwork', async () => {
	const fetchSpy = vi.spyOn(window, 'fetch');
	const track = { title: 'A song', artist: 'An artist', url: 'https://www.last.fm/music/artist/_/song', imageUrl: 'https://lastfm-img.freetls.fastly.net/cover.png' };
	await shareNowPlaying(track);
	await shareNowPlaying({ ...track, imageUrl: null });
	for (const [props] of vi.mocked(os.post).mock.calls) expect(props).toEqual({ initialText: track.url, initialFiles: [] });
	expect(uploadFile).not.toHaveBeenCalled();
	expect(fetchSpy.mock.calls.filter(([input]) => /lastfm-img|\/proxy\//.test(String(input)))).toHaveLength(0);
});
