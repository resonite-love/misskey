/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { UsersRepository, UserProfilesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { RoleService } from '@/core/RoleService.js';
import { resolveGridspaceConfig } from './peer-protocol.js';
import { requestGridspacePeer } from './peer-client.js';
import { moderationEmailPath, parseModerationEmail, type ModerationEmail, type ModerationEmailRequest } from './moderation-email-protocol.js';

@Injectable()
export class GridspaceModerationService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private users: UsersRepository,
		@Inject(DI.userProfilesRepository) private profiles: UserProfilesRepository,
		private roles: RoleService,
	) {}

	/** Fetch on demand for moderation; never persist remote email in federated profiles. */
	public async remoteEmail(target: MiUser, viewer: MiUser): Promise<ModerationEmail | null> {
		if (target.host === null || viewer.host !== null || viewer.isSuspended) return null;
		const peer = resolveGridspaceConfig(this.config.gridspace, this.config.url, process.env);
		if (!peer || target.host !== new URL(peer.peerOrigin).host || !await this.roles.isModerator(viewer)) return null;
		const input: ModerationEmailRequest = {
			username: target.username,
			requesterIsAdministrator: await this.roles.isAdministrator(viewer),
		};
		try {
			return parseModerationEmail(await requestGridspacePeer(peer, moderationEmailPath, input, 8192, Date.now() + 3000));
		} catch {
			// Older or unavailable peers must not prevent opening the moderation screen.
			return null;
		}
	}

	/** Called only by the signed peer route; it cannot relay a third server's email. */
	public async peerEmail(input: ModerationEmailRequest): Promise<ModerationEmail> {
		const unavailable = { email: null, emailVerified: false };
		if (!resolveGridspaceConfig(this.config.gridspace, this.config.url, process.env)) return unavailable;
		const user = await this.users.findOneBy({ usernameLower: input.username.toLowerCase(), host: IsNull() });
		if (!user || (!input.requesterIsAdministrator && await this.roles.isAdministrator(user))) return unavailable;
		const profile = await this.profiles.findOne({ where: { userId: user.id }, select: { email: true, emailVerified: true } });
		return profile ? { email: profile.email, emailVerified: profile.emailVerified } : unavailable;
	}
}
