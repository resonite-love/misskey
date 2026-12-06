/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NowPlayingService } from '@/core/NowPlayingService.js';
import { meta as nowPlayingMeta } from '../users/now-playing.js';

export const meta = {
	tags: ['meta'],
	description: 'Get public Last.fm track metadata for a music link card.',
	requireCredential: false,
	limit: { duration: 60_000, max: 60 },
	res: { ...nowPlayingMeta.res.items.properties.track, nullable: true },
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		artist: { type: 'string', minLength: 1, maxLength: 1000, pattern: '\\S' },
		title: { type: 'string', minLength: 1, maxLength: 1000, pattern: '\\S' },
	},
	required: ['artist', 'title'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private nowPlayingService: NowPlayingService) {
		super(meta, paramDef, async ps => this.nowPlayingService.getTrackInfo(ps.artist, ps.title));
	}
}
