/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { readPeerListening, readPeerPlayback } from './music-status-protocol.js';

const origin = 'https://peer.example';
const track = { title: 'Song', artist: 'Artist', album: 'Album', imageUrl: 'https://lastfm-img.freetls.fastly.net/cover.png', url: 'https://www.last.fm/music/Artist/_/Song' };
const user = { id: 'source', username: 'alice', name: 'Alice', avatarUrl: origin + '/avatar.png' };

describe('paired music wire data', () => {
	test('accepts bounded source data and reconstructs safe track metadata', () => {
		expect(readPeerPlayback({ origin, items: [{ userId: 'source', track }] }, origin, ['source'])).toEqual([{ userId: 'source', track }]);
		expect(readPeerListening({ origin, items: [{ user, track }] }, origin, 1)).toEqual([{ user, track }]);
		const unsafe = { ...track, imageUrl: 'https://evil.example/cover.png' };
		expect(readPeerListening({ origin, items: [{ user, track: unsafe }] }, origin, 1)[0].track.imageUrl).toBeNull();
	});

	test('rejects a different source, unrequested or duplicate identities and excessive pages', () => {
		for (const value of [
			{ origin: 'https://evil.example', items: [] },
			{ origin, items: [{ userId: 'other', track }] },
			{ origin, items: [{ userId: 'source', track }, { userId: 'source', track }] },
		]) expect(() => readPeerPlayback(value, origin, ['source'])).toThrow();
		expect(() => readPeerListening({ origin, items: [{ user, track }, { user, track }] }, origin, 2)).toThrow();
		expect(() => readPeerListening({ origin, items: [{ user, track }] }, origin, 0)).toThrow();
	});

	test('rejects unsafe track links, malformed names and unsafe avatars', () => {
		for (const badTrack of [{ ...track, url: 'javascript:alert(1)' }, { ...track, title: '' }, { ...track, artist: 'x'.repeat(1001) }]) {
			expect(() => readPeerPlayback({ origin, items: [{ userId: 'source', track: badTrack }] }, origin, ['source'])).toThrow();
		}
		for (const badUser of [{ ...user, id: '../source' }, { ...user, username: 'bad/name' }, { ...user, avatarUrl: 'javascript:alert(1)' }, { ...user, avatarUrl: 'https://user:pass@peer.example/avatar' }]) {
			expect(() => readPeerListening({ origin, items: [{ user: badUser, track }] }, origin, 1)).toThrow();
		}
	});
});
