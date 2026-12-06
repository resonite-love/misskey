/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import promiseLimit from 'promise-limit';
import { setTimeout } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { channel } from 'node:diagnostics_channel';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { MetaService } from '@/core/MetaService.js';
import { StatusError } from '@/misc/status-error.js';

export type NowPlayingTrack = { title: string; artist: string; url: string; album: string | null; imageUrl: string | null };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function parseCover(images: unknown): string | null {
	if (!Array.isArray(images)) return null;
	for (const size of ['extralarge', 'large', 'medium', 'small']) {
		for (const image of images) {
			if (!isRecord(image) || image.size !== size || typeof image['#text'] !== 'string') continue;
			if (image['#text'].length > 2048) continue;
			try {
				const url = new URL(image['#text']);
				if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
				if (!['lastfm-img.freetls.fastly.net', 'lastfm.freetls.fastly.net', 'lastfm-img2.akamaized.net'].includes(url.hostname)) continue;
				return url.href;
			} catch { /* Skip unavailable artwork. */ }
		}
	}
	return null;
}

export function parseNowPlaying(response: unknown): NowPlayingTrack | null {
	if (!isRecord(response) || !isRecord(response.recenttracks)) return null;
	const tracks = response.recenttracks.track;
	const track: unknown = Array.isArray(tracks) ? tracks[0] : tracks;
	if (!isRecord(track) || !isRecord(track['@attr']) || track['@attr'].nowplaying !== 'true') return null;
	return parseTrack(track.name, isRecord(track.artist) ? track.artist['#text'] : null,
		isRecord(track.album) ? track.album['#text'] : null, track.image);
}

export function parseTrackInfo(response: unknown): NowPlayingTrack | null {
	if (!isRecord(response) || !isRecord(response.track)) return null;
	const track = response.track;
	return parseTrack(track.name, isRecord(track.artist) ? track.artist.name : null,
		isRecord(track.album) ? track.album.title : null, isRecord(track.album) ? track.album.image : null);
}

function parseTrack(title: unknown, artist: unknown, album: unknown, images: unknown): NowPlayingTrack | null {
	if (typeof title !== 'string' || typeof artist !== 'string' || !title.trim() || !artist.trim()) return null;
	if (title.length > 1000 || artist.length > 1000) return null;
	return {
		title,
		artist,
		url: `https://www.last.fm/music/${encodeURIComponent(artist)}/_/${encodeURIComponent(title)}`,
		album: typeof album === 'string' && album.trim() && album.length <= 1000 ? album : null,
		imageUrl: parseCover(images),
	};
}

@Injectable()
export class NowPlayingService {
	private readonly cache = new Map<string, { expires: number; track: NowPlayingTrack | null }>();
	private readonly pending = new Map<string, Promise<NowPlayingTrack | null>>();
	private readonly cards = new Map<string, { expires: number; track: NowPlayingTrack | null }>();
	private readonly cardPending = new Map<string, Promise<NowPlayingTrack | null>>();
	private readonly limit = promiseLimit<NowPlayingTrack | null>(1);
	private backoff: { apiKey: string; until: number } | null = null;

	constructor(
		@Inject(DI.config) private config: Config,
		private httpRequestService: HttpRequestService,
		private metaService: MetaService,
	) {}

	public async getTrack(username: string): Promise<NowPlayingTrack | null> {
		const apiKey = (await this.metaService.fetch()).lastFmApiKey ?? this.config.lastFmApiKey;
		if (!apiKey) return null;
		if (this.isBackingOff(apiKey)) return null;
		const key = `${apiKey}:${username.toLowerCase()}`;
		const cached = this.cache.get(key);
		if (cached && cached.expires > Date.now()) return cached.track;
		const pending = this.pending.get(key);
		if (pending) return this.withResponseDeadline(pending);
		if (this.pending.size >= 128) return null;
		const queuedAt = Date.now();
		const request = this.limit(async () => {
			// Do not build a long backlog when the upstream is slow or unavailable.
			if (Date.now() - queuedAt > 10_000) return null;
			let track: NowPlayingTrack | null = null;
			try {
				const url = new URL('https://ws.audioscrobbler.com/2.0/');
				url.search = new URLSearchParams({
					method: 'user.getRecentTracks', user: username,
					api_key: apiKey, format: 'json', limit: '1',
				}).toString();
				track = parseNowPlaying(await this.request(apiKey, url));
				if (track?.imageUrl && track.album) this.cacheCard(this.cardKey(apiKey, track.artist, track.title), track);
			} catch {
				// Fail closed. Never keep a stale song, or log a URL containing the API key.
			}
			if (this.cache.size >= 1000) this.cache.delete(this.cache.keys().next().value!);
			// Expire just before the five-second UI tick, including its initial debounce/HTTP delay.
			this.cache.set(key, { expires: Date.now() + 4000, track });
			await setTimeout(250);
			return track;
		}).finally(() => { this.pending.delete(key); });
		this.pending.set(key, request);
		return this.withResponseDeadline(request);
	}

	public async getTrackInfo(artist: string, title: string): Promise<NowPlayingTrack | null> {
		const apiKey = (await this.metaService.fetch()).lastFmApiKey ?? this.config.lastFmApiKey;
		if (!apiKey) return null;
		const key = this.cardKey(apiKey, artist, title);
		const cached = this.cards.get(key);
		if (cached && cached.expires > Date.now()) return cached.track;
		if (this.isBackingOff(apiKey)) return null;
		const pending = this.cardPending.get(key);
		if (pending) return this.withResponseDeadline(pending, 6000);
		if (this.cardPending.size >= 32) return null;
		const queuedAt = Date.now();
		const request = this.limit(async () => {
			if (Date.now() - queuedAt > 5000) return null;
			let track: NowPlayingTrack | null = null;
			try {
				const url = new URL('https://ws.audioscrobbler.com/2.0/');
				url.search = new URLSearchParams({ method: 'track.getInfo', artist, track: title, autocorrect: '1', api_key: apiKey, format: 'json' }).toString();
				track = parseTrackInfo(await this.request(apiKey, url));
			} catch { /* Keep shared links usable when metadata is unavailable. */ }
			this.cacheCard(key, track);
			await setTimeout(250);
			return track;
		}).finally(() => { this.cardPending.delete(key); });
		this.cardPending.set(key, request);
		return this.withResponseDeadline(request, 6000);
	}

	private isBackingOff(apiKey: string): boolean {
		return this.backoff?.apiKey === apiKey && this.backoff.until > Date.now();
	}

	private async request(apiKey: string, url: URL): Promise<unknown> {
		// Check again inside the serial queue so already queued calls also respect a new cooldown.
		if (this.isBackingOff(apiKey)) return null;
		const started = performance.now();
		let statusCode = 0;
		let apiErrorCode = 0;
		try {
			const body = await this.httpRequestService.getJson(url.href);
			statusCode = 200;
			if (isRecord(body) && Number.isInteger(body.error) && Number(body.error) > 0 && Number(body.error) < 1000) apiErrorCode = Number(body.error);
			if (apiErrorCode === 29) this.backoff = { apiKey, until: Date.now() + 60_000 };
			return body;
		} catch (error) {
			if (error instanceof StatusError) statusCode = error.statusCode;
			if (statusCode === 429) this.backoff = { apiKey, until: Date.now() + 60_000 };
			throw error;
		} finally {
			// Only fixed numeric fields cross the optional observability bridge. Never publish the URL, key, user or response.
			channel('misskey.lastfm.request').publish({ statusCode, apiErrorCode, durationMs: performance.now() - started });
		}
	}

	private cardKey(apiKey: string, artist: string, title: string): string {
		return JSON.stringify([apiKey, artist.toLowerCase(), title.toLowerCase()]);
	}

	private cacheCard(key: string, track: NowPlayingTrack | null): void {
		if (this.cards.size >= 1000) this.cards.delete(this.cards.keys().next().value!);
		this.cards.set(key, { expires: Date.now() + (track ? 86_400_000 : 30_000), track });
	}

	private withResponseDeadline(request: Promise<NowPlayingTrack | null>, timeout = 1500): Promise<NowPlayingTrack | null> {
		// Warm the shared cache in the background, while keeping the UI responsive.
		return Promise.race([request, setTimeout(timeout, null, { ref: false })]);
	}
}
