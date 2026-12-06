/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

export function parseLastFmTrackUrl(value: string): NowPlayingTrack | null {
	try {
		const url = new URL(value);
		if (!['http:', 'https:'].includes(url.protocol) || !['last.fm', 'www.last.fm'].includes(url.hostname)) return null;
		if (url.username || url.password || url.port) return null;
		const match = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?music\/(?:\+noredirect\/)?([^/]+)\/_\/([^/]+)\/?$/i.exec(url.pathname);
		if (!match) return null;
		const artist = decodeURIComponent(match[1].replace(/\+/g, ' '));
		const title = decodeURIComponent(match[2].replace(/\+/g, ' '));
		if (!artist.trim() || !title.trim() || artist.length > 1000 || title.length > 1000) return null;
		return { artist, title, url: `https://www.last.fm/music/${encodeURIComponent(artist)}/_/${encodeURIComponent(title)}`, album: null, imageUrl: null };
	} catch {
		return null;
	}
}

export function getSharedLastFmTrackUrl(initialText: string | undefined, currentText: string): string | null {
	const initial = parseLastFmTrackUrl(initialText ?? '');
	if (!initial) return null;
	return extractUrlFromMfm(mfm.parse(currentText)).some(url => parseLastFmTrackUrl(url)?.url === initial.url) ? initial.url : null;
}

const cache = new Map<string, { expires: number; result: Promise<NowPlayingTrack | null> }>();

export function getLastFmTrackInfo(track: NowPlayingTrack): Promise<NowPlayingTrack | null> {
	const cached = cache.get(track.url);
	if (cached && cached.expires > Date.now()) return cached.result;
	const entry: { expires: number; result: Promise<NowPlayingTrack | null> } = {
		expires: Date.now() + 300_000,
		result: misskeyApi('lastfm/track', { artist: track.artist, title: track.title }, undefined, AbortSignal.timeout(8000))
			.catch(() => null).then(result => {
				entry.expires = Date.now() + (result ? 300_000 : 30_000);
				return result ?? null;
			}),
	};
	if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
	cache.set(track.url, entry);
	return entry.result;
}
