/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NowPlayingService } from '@/core/NowPlayingService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { QueryService } from '@/core/QueryService.js';
import { meta as nowPlayingMeta } from './now-playing.js';

export const meta = {
	tags: ['users'],
	description: 'List currently playing tracks from recently active local users who allow public discovery.',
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
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private nowPlayingService: NowPlayingService,
		private userEntityService: UserEntityService,
		private queryService: QueryService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const query = this.usersRepository.createQueryBuilder('user')
				.where('user.host IS NULL')
				.andWhere('user.showNowPlaying = TRUE')
				.andWhere('user.lastFmUsername IS NOT NULL')
				.andWhere('user.isExplorable = TRUE')
				.andWhere('user.isSuspended = FALSE')
				.andWhere('user.isDeleted = FALSE')
				.orderBy('user.lastActiveDate', 'DESC', 'NULLS LAST')
				.addOrderBy('user.id', 'DESC')
				.limit(40);
			if (me) {
				this.queryService.generateMutedUserQueryForUsers(query, me);
				this.queryService.generateBlockQueryForUsers(query, me);
			} else {
				query.andWhere('user.requireSigninToViewContents = FALSE');
			}
			const users = await query.getMany();
			const playing = await Promise.all(users.map(async user => ({
				user,
				track: await this.nowPlayingService.getTrack(user.lastFmUsername!),
			})));
			return Promise.all(playing.filter(item => item.track != null).slice(0, ps.limit).map(async item => ({
				user: await this.userEntityService.pack(item.user, me, { schema: 'UserLite' }),
				track: item.track!,
			})));
		});
	}
}
