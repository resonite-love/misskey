/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { channel } from 'node:diagnostics_channel';
import { StatusError } from '@/misc/status-error.js';
import { NowPlayingService, parseNowPlaying, parseTrackInfo } from '@/core/NowPlayingService.js';
import type { Config } from '@/config.js';
import type { HttpRequestService } from '@/core/HttpRequestService.js';
import type { MetaService } from '@/core/MetaService.js';

const song = { name: '夜に駆ける', artist: { '#text': 'YOASOBI' }, '@attr': { nowplaying: 'true' }, url: 'javascript:alert(1)' };
const response = { recenttracks: { track: [song] } };

function service(key: string | undefined = 'test-key') {
	const getJson = vi.fn().mockResolvedValue(response);
	const fetch = vi.fn().mockResolvedValue({ lastFmApiKey: null });
	return {
		getJson, fetch,
		instance: new NowPlayingService({ lastFmApiKey: key } as Config, { getJson } as unknown as HttpRequestService, { fetch } as unknown as MetaService),
	};
}

afterEach(() => { vi.useRealTimers(); });

describe('Last.fm now playing', () => {
	test.each(['http429', 'api29'])('records %s without credentials and pauses queued playback/card calls for a minute', async failure => {
		vi.useFakeTimers();
		const { instance, getJson } = service('private-key');
		const events: unknown[] = [];
		const listener = (value: unknown) => { events.push(value); };
		channel('misskey.lastfm.request').subscribe(listener);
		if (failure === 'http429') getJson.mockRejectedValue(new StatusError('private provider error', 429));
		else getJson.mockResolvedValue({ error: 29, message: 'private provider error' });
		try {
			const queued = Promise.all([instance.getTrack('private-account'), instance.getTrack('second'), instance.getTrackInfo('Artist', 'Song')]);
			await vi.advanceTimersByTimeAsync(750);
			expect(await queued).toEqual([null, null, null]);
			expect(getJson).toHaveBeenCalledTimes(1);
			expect(events).toEqual([{ statusCode: failure === 'http429' ? 429 : 200, apiErrorCode: failure === 'api29' ? 29 : 0, durationMs: expect.any(Number) }]);
			expect(JSON.stringify(events)).not.toMatch(/private|https|api_key/);
			await vi.advanceTimersByTimeAsync(58_000);
			expect(await instance.getTrack('third')).toBeNull();
			expect(getJson).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(2000);
			getJson.mockResolvedValue(response);
			const recovered = instance.getTrack('private-account');
			await vi.advanceTimersByTimeAsync(250);
			expect(await recovered).not.toBeNull();
			expect(getJson).toHaveBeenCalledTimes(2);
		} finally { channel('misskey.lastfm.request').unsubscribe(listener); }
	});

	test('a card metadata rate limit also pauses playback without blocking a newly configured key', async () => {
		vi.useFakeTimers();
		const { instance, getJson, fetch } = service('old-key');
		getJson.mockResolvedValueOnce({ error: 29 });
		const card = instance.getTrackInfo('Artist', 'Song');
		await vi.advanceTimersByTimeAsync(250);
		expect(await card).toBeNull();
		expect(await instance.getTrack('alice')).toBeNull();
		expect(getJson).toHaveBeenCalledTimes(1);
		fetch.mockResolvedValue({ lastFmApiKey: 'new-key' });
		const playing = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		expect(await playing).not.toBeNull();
		expect(getJson).toHaveBeenCalledTimes(2);
	});
	test('reads permanent track metadata without treating it as live playback', () => {
		const response = { track: { name: 'GO GHOST', artist: { name: 'King Gnu' }, album: { title: 'Go Ghost', image: [{ size: 'large', '#text': 'https://lastfm-img.freetls.fastly.net/cover.png' }] } } };
		expect(parseTrackInfo(response)).toEqual({ title: 'GO GHOST', artist: 'King Gnu', album: 'Go Ghost', imageUrl: 'https://lastfm-img.freetls.fastly.net/cover.png', url: 'https://www.last.fm/music/King%20Gnu/_/GO%20GHOST' });
		expect(parseNowPlaying(response)).toBeNull();
		expect(parseTrackInfo({ error: 6 })).toBeNull();
	});

	test('coalesces and caches card metadata for 24 hours', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		getJson.mockResolvedValue({ track: { name: 'Song', artist: { name: 'Artist' } } });
		const requests = Promise.all([instance.getTrackInfo('Artist', 'Song'), instance.getTrackInfo('artist', 'song')]);
		await vi.advanceTimersByTimeAsync(250);
		expect((await requests)[0]).toMatchObject({ title: 'Song', artist: 'Artist' });
		expect(getJson).toHaveBeenCalledTimes(1);
		expect(new URL(getJson.mock.calls[0][0]).searchParams.get('method')).toBe('track.getInfo');
		await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
		expect(await instance.getTrackInfo('Artist', 'Song')).not.toBeNull();
		expect(getJson).toHaveBeenCalledTimes(1);
	});

	test('reuses recent playback metadata for a shared card without a second upstream call', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		getJson.mockResolvedValue({ recenttracks: { track: [{ ...song, album: { '#text': 'THE BOOK' }, image: [{ size: 'large', '#text': 'https://lastfm-img.freetls.fastly.net/cover.png' }] }] } });
		const playing = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		const track = (await playing)!;
		expect(await instance.getTrackInfo(track.artist, track.title)).toEqual(track);
		expect(getJson).toHaveBeenCalledTimes(1);
	});

	test('fills missing playback artwork from permanent track metadata', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		const playing = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		const track = (await playing)!;
		getJson.mockResolvedValue({ track: { name: track.title, artist: { name: track.artist }, album: { title: 'THE BOOK', image: [{ size: 'large', '#text': 'https://lastfm-img.freetls.fastly.net/cover.png' }] } } });
		const card = instance.getTrackInfo(track.artist, track.title);
		await vi.advanceTimersByTimeAsync(250);
		expect(await card).toMatchObject({ imageUrl: 'https://lastfm-img.freetls.fastly.net/cover.png' });
		expect(getJson).toHaveBeenCalledTimes(2);
	});

	test('returns null for card metadata without a configured key', async () => {
		const { instance, getJson } = service('');
		expect(await instance.getTrackInfo('Artist', 'Song')).toBeNull();
		expect(getJson).not.toHaveBeenCalled();
	});

	test('reads the current track and constructs a safe Last.fm link', () => {
		expect(parseNowPlaying(response)).toEqual({
			title: song.name, artist: 'YOASOBI', url: `https://www.last.fm/music/YOASOBI/_/${encodeURIComponent(song.name)}`,
			album: null, imageUrl: null,
		});
		expect(parseNowPlaying({ recenttracks: { track: song } })).toEqual(parseNowPlaying(response));
	});

	test('reads the album and prefers the largest Last.fm cover', () => {
		const track = { ...song, album: { '#text': 'THE BOOK' }, image: [
			{ size: 'small', '#text': 'https://lastfm-img.freetls.fastly.net/i/u/34s/cover.png' },
			{ size: 'extralarge', '#text': 'https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.png' },
		] };
		expect(parseNowPlaying({ recenttracks: { track } })).toMatchObject({
			album: 'THE BOOK', imageUrl: 'https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.png',
		});
	});

	test.each(['', 'javascript:alert(1)', 'http://lastfm-img.freetls.fastly.net/cover.png', 'https://example.com/cover.png', 'https://user:pass@lastfm-img.freetls.fastly.net/cover.png'])('ignores unavailable or untrusted artwork: %s', imageUrl => {
		expect(parseNowPlaying({ recenttracks: { track: { ...song, image: [{ size: 'large', '#text': imageUrl }] } } })).toMatchObject({ imageUrl: null });
	});

	test.each([null, {}, { recenttracks: { track: [] } },
		{ recenttracks: { track: [{ ...song, '@attr': undefined }] } },
		{ recenttracks: { track: [{ ...song, '@attr': { nowplaying: 'false' } }] } },
		{ recenttracks: { track: [{ ...song, name: '' }] } },
		{ recenttracks: { track: [{ ...song, artist: {} }] } },
	])('does not mistake recent or malformed tracks for current playback: %j', input => {
		expect(parseNowPlaying(input)).toBeNull();
	});

	test('does not contact Last.fm without a configured key', async () => {
		const { instance, getJson } = service('');
		expect(await instance.getTrack('alice')).toBeNull();
		expect(getJson).not.toHaveBeenCalled();
	});

	test('uses the control-panel key immediately and falls back to server configuration after removal', async () => {
		vi.useFakeTimers();
		const { instance, getJson, fetch } = service('config-key');
		fetch.mockResolvedValue({ lastFmApiKey: 'admin-key' });
		const first = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		await first;
		expect(new URL(getJson.mock.calls[0][0]).searchParams.get('api_key')).toBe('admin-key');
		fetch.mockResolvedValue({ lastFmApiKey: null });
		const second = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		await second;
		expect(new URL(getJson.mock.calls[1][0]).searchParams.get('api_key')).toBe('config-key');
	});

	test('coalesces usernames case-insensitively and caches between five-second polls', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		const requests = Promise.all([instance.getTrack('Alice'), instance.getTrack('alice')]);
		await vi.advanceTimersByTimeAsync(250);
		expect(await requests).toEqual([parseNowPlaying(response), parseNowPlaying(response)]);
		expect(await instance.getTrack('ALICE')).toEqual(parseNowPlaying(response));
		expect(getJson).toHaveBeenCalledTimes(1);
		const url = new URL(getJson.mock.calls[0][0]);
		expect(url.origin).toBe('https://ws.audioscrobbler.com');
		expect(url.searchParams.get('method')).toBe('user.getRecentTracks');
		getJson.mockResolvedValue({ recenttracks: { track: [] } });
		await vi.advanceTimersByTimeAsync(5000);
		const stopped = instance.getTrack('Alice');
		await vi.advanceTimersByTimeAsync(250);
		expect(await stopped).toBeNull();
	});

	test('clears an expired song if Last.fm fails', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		const first = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		expect(await first).not.toBeNull();
		await vi.advanceTimersByTimeAsync(5000);
		getJson.mockRejectedValue(new Error('upstream unavailable'));
		const failed = instance.getTrack('alice');
		await vi.advanceTimersByTimeAsync(250);
		expect(await failed).toBeNull();
		expect(await instance.getTrack('alice')).toBeNull();
	});

	test('bounds a cold batch response even when Last.fm stalls, then warms the cache', async () => {
		vi.useFakeTimers();
		const { instance, getJson } = service();
		let resolve!: (value: unknown) => void;
		getJson.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
		const batch = Promise.all(Array.from({ length: 40 }, (_, i) => instance.getTrack(`user${i}`)));
		await vi.advanceTimersByTimeAsync(1500);
		expect(await batch).toEqual(Array(40).fill(null));
		expect(getJson).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(10_000);
		resolve(response);
		await vi.advanceTimersByTimeAsync(250);
		expect(await instance.getTrack('user0')).toEqual(parseNowPlaying(response));
		// Expired queued jobs do not trigger a burst of delayed upstream requests.
		expect(getJson).toHaveBeenCalledTimes(1);
	});
});
