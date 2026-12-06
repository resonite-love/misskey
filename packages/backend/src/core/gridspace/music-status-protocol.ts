/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { parseTrackInfo } from '@/core/NowPlayingService.js';
import type { NowPlayingTrack } from '@/core/NowPlayingService.js';

export const musicStatusCapability = 'music-status-v1';
export const musicUserIdPattern = '^(?:gridspace:)?[a-zA-Z0-9]{1,32}$';
export const sourceUserIdPattern = '^[a-zA-Z0-9]{1,32}$';
export type MusicStatusRequest = { userIds?: string[]; limit?: number; viewerId?: string };
export type Playback = { userId: string; track: NowPlayingTrack | null };
export type MusicAuthor = { id: string; username: string; name: string | null; avatarUrl: string };
export type ListeningItem = { user: MusicAuthor; track: NowPlayingTrack };

export const musicStatusRequestSchema = {
	type: 'object', additionalProperties: false,
	properties: {
		userIds: { type: 'array', minItems: 1, maxItems: 40, uniqueItems: true, items: { type: 'string', pattern: sourceUserIdPattern } },
		limit: { type: 'integer', minimum: 1, maximum: 20 },
		viewerId: { type: 'string', pattern: sourceUserIdPattern },
	},
	oneOf: [{ required: ['userIds'] }, { required: ['limit'] }],
} as const;

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function track(value: unknown): NowPlayingTrack {
	if (!record(value)) throw new Error('Invalid playback');
	const parsed = parseTrackInfo({ track: {
		name: value.title, artist: { name: value.artist },
		album: { title: value.album, image: [{ size: 'extralarge', '#text': value.imageUrl }] },
	} });
	if (!parsed || value.url !== parsed.url) throw new Error('Invalid playback');
	return parsed;
}

function page(value: unknown, origin: string, limit: number): unknown[] {
	if (!record(value) || value.origin !== origin || !Array.isArray(value.items) || value.items.length > limit) throw new Error('Invalid music page');
	return value.items;
}

export function readPeerPlayback(value: unknown, origin: string, requested: string[]): Playback[] {
	const seen = new Set<string>();
	return page(value, origin, requested.length).map(item => {
		if (!record(item) || typeof item.userId !== 'string' || !requested.includes(item.userId) || seen.has(item.userId)) throw new Error('Invalid music author');
		seen.add(item.userId);
		return { userId: item.userId, track: item.track === null ? null : track(item.track) };
	});
}

export function readPeerListening(value: unknown, origin: string, limit: number): ListeningItem[] {
	const seen = new Set<string>();
	return page(value, origin, limit).map(item => {
		if (!record(item) || !record(item.user)) throw new Error('Invalid music author');
		const user = item.user;
		if (typeof user.id !== 'string' || !new RegExp(sourceUserIdPattern).test(user.id) || seen.has(user.id) ||
			typeof user.username !== 'string' || !/^[a-zA-Z0-9_]{1,128}$/.test(user.username) ||
			(user.name !== null && (typeof user.name !== 'string' || user.name.length > 1024)) ||
			typeof user.avatarUrl !== 'string' || user.avatarUrl.length > 4096) throw new Error('Invalid music author');
		const avatar = new URL(user.avatarUrl);
		if (!['https:', 'http:'].includes(avatar.protocol) || avatar.username || avatar.password) throw new Error('Invalid music avatar');
		seen.add(user.id);
		return { user: { id: user.id, username: user.username, name: user.name as string | null, avatarUrl: avatar.href }, track: track(item.track) };
	});
}
