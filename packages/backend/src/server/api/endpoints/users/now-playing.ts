/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import { musicUserIdPattern } from '@/core/gridspace/music-status-protocol.js';

export const meta = {
	tags: ['users'],
	description: 'Get the current Last.fm track for opted-in local and paired-server users. Returns null when playback is unavailable.',
	requireCredential: false,
	limit: { duration: 10_000, max: 10 },
	res: {
		type: 'array', optional: false, nullable: false,
		items: {
			type: 'object', optional: false, nullable: false,
			properties: {
				userId: { type: 'string', optional: false, nullable: false },
				track: {
					type: 'object', optional: false, nullable: true,
					properties: {
						title: { type: 'string', optional: false, nullable: false },
						artist: { type: 'string', optional: false, nullable: false },
						url: { type: 'string', format: 'url', optional: false, nullable: false },
						album: { type: 'string', optional: true, nullable: true },
						imageUrl: { type: 'string', format: 'url', optional: true, nullable: true },
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userIds: { type: 'array', uniqueItems: true, minItems: 1, maxItems: 40, items: { type: 'string', pattern: musicUserIdPattern } },
	},
	required: ['userIds'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(private musicStatus: GridspaceNowPlayingService) {
		super(meta, paramDef, (ps, me) => this.musicStatus.tracks(ps.userIds, me));
	}
}
