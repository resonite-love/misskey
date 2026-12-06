/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In, IsNull } from 'typeorm';
import type { UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NowPlayingService } from '@/core/NowPlayingService.js';

export const meta = {
	tags: ['users'],
	description: 'Get the current Last.fm track for opted-in local users. Returns null when playback is unavailable.',
	requireCredential: false,
	limit: { duration: 10_000, max: 10 },
	res: {
		type: 'array', optional: false, nullable: false,
		items: {
			type: 'object', optional: false, nullable: false,
			properties: {
				userId: { type: 'string', format: 'id', optional: false, nullable: false },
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
		userIds: { type: 'array', uniqueItems: true, minItems: 1, maxItems: 40, items: { type: 'string', format: 'misskey:id' } },
	},
	required: ['userIds'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private nowPlayingService: NowPlayingService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const users = await this.usersRepository.findBy({
				id: In(ps.userIds), host: IsNull(), showNowPlaying: true, isSuspended: false, isDeleted: false,
			});
			return Promise.all(ps.userIds.map(async userId => {
				const user = users.find(u => u.id === userId);
				const track = user?.lastFmUsername && (!user.requireSigninToViewContents || me)
					? await this.nowPlayingService.getTrack(user.lastFmUsername) : null;
				return { userId, track };
			}));
		});
	}
}
