/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import { meta as nowPlayingMeta } from './now-playing.js';

export const meta = {
	tags: ['users'],
	description: 'List currently playing tracks from recently active local and paired-server users who allow public discovery.',
	requireCredential: false,
	limit: { duration: 10_000, max: 10 },
	res: {
		type: 'array', optional: false, nullable: false,
		items: {
			type: 'object', optional: false, nullable: false,
			properties: {
				user: { type: 'object', ref: 'UserLite', optional: false, nullable: false },
				track: { ...nowPlayingMeta.res.items.properties.track, nullable: false },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: { limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 } },
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private musicStatus: GridspaceNowPlayingService) {
		super(meta, paramDef, (ps, me) => this.musicStatus.listening(ps.limit, me));
	}
}
