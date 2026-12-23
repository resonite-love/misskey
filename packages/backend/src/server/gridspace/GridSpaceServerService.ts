/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { resolveGridspaceConfig } from '@/core/gridspace/peer-protocol.js';
import { GridspaceNoteService } from '@/core/gridspace/GridspaceNoteService.js';
import { TimelinePeerService } from '@/core/gridspace/timeline/TimelinePeerService.js';
import { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import { GridspaceLinkError, GridspaceLinkService } from '@/core/gridspace/GridspaceLinkService.js';
import { GridspaceHistoryService } from '@/core/gridspace/GridspaceHistoryService.js';
import { GridspaceSearchService } from '@/core/gridspace/GridspaceSearchService.js';
import { VIDEO_REQUESTS_PER_MINUTE } from '@/core/gridspace/private-video.js';
import { GridspacePrivateService } from '@/core/gridspace/GridspacePrivateService.js';
import { GridspacePublicNoteService } from '@/core/gridspace/GridspacePublicNoteService.js';
import { GridspaceNotificationService } from '@/core/gridspace/GridspaceNotificationService.js';
import { GridspaceNoteMenuService } from '@/core/gridspace/GridspaceNoteMenuService.js';
import { GridspaceActionService } from '@/core/gridspace/GridspaceActionService.js';
import { GridspaceReactionService } from '@/core/gridspace/GridspaceReactionService.js';
import { GridspaceReactionDeliveryService } from '@/core/gridspace/GridspaceReactionDeliveryService.js';
import { GridspaceReactionNotificationService } from '@/core/gridspace/GridspaceReactionNotificationService.js';
import { GridspaceReplyService } from '@/core/gridspace/GridspaceReplyService.js';
import { GridspaceChannelService } from '@/core/gridspace/GridspaceChannelService.js';
import { GridspaceSharedDriveService } from '@/core/gridspace/GridspaceSharedDriveService.js';
import { GridspaceManagedResourceService } from '@/core/gridspace/GridspaceManagedResourceService.js';
import { GridspaceContentService } from '@/core/gridspace/GridspaceContentService.js';
import { GridspaceNoteClipsService } from '@/core/gridspace/GridspaceNoteClipsService.js';
import { GridspaceEmojiSyncService } from '@/core/gridspace/GridspaceEmojiSyncService.js';
import { GridspaceDriveService } from '@/core/gridspace/GridspaceDriveService.js';
import { RoleService } from '@/core/RoleService.js';
import { GridspaceModerationService } from '@/core/gridspace/GridspaceModerationService.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import type { Config } from '@/config.js';
import type { GridspacePeerConfig } from '@/core/gridspace/peer-protocol.js';
import { GridspacePlacementService } from '@/core/gridspace/GridspacePlacementService.js';
import { GridspacePlacementActionService } from '@/core/gridspace/GridspacePlacementActionService.js';
import { placementSchemas } from '@/core/gridspace/placement-protocol.js';
import { placementTimelineRequestSchema, TimelinePlacementSource } from '@/core/gridspace/timeline/TimelinePlacementSource.js';
import { registerGridspacePeer, type PlacementRoute } from './peer-server.js';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

@Injectable()
export class GridSpaceServerService {
	private readonly peer: GridspacePeerConfig | null;

	constructor(
		@Inject(DI.config) config: Config,
		@Inject(DI.redis) private redis: Redis.Redis,
		private links: GridspaceLinkService,
		private musicStatus: GridspaceNowPlayingService,
		private notes: GridspaceNoteService,
		private timelinePeer: TimelinePeerService,
		private history: GridspaceHistoryService,
		private search: GridspaceSearchService,
		private privateNotes: GridspacePrivateService,
		private publicNotes: GridspacePublicNoteService,
		private replies: GridspaceReplyService,
		private channels: GridspaceChannelService,
		private actions: GridspaceActionService,
		private noteMenus: GridspaceNoteMenuService,
		private reactions: GridspaceReactionService,
		private reactionDelivery: GridspaceReactionDeliveryService,
		private reactionNotifications: GridspaceReactionNotificationService,
		private notifications: GridspaceNotificationService,
		private roles: RoleService,
		private moderation: GridspaceModerationService,
		private limiter: RateLimiterService,
		private drive: GridspaceDriveService,
		private content: GridspaceContentService,
		private sharedDrive: GridspaceSharedDriveService,
		private managed: GridspaceManagedResourceService,
		private noteClips: GridspaceNoteClipsService,
		private emojiSync: GridspaceEmojiSyncService,
		private placements: GridspacePlacementService,
		private placementActions: GridspacePlacementActionService,
		private placementTimeline: TimelinePlacementSource,
	) {
		this.peer = resolveGridspaceConfig(config.gridspace, config.url, process.env);
	}

	private placementRoutes(): PlacementRoute[] {
		const operations = (Object.keys(placementSchemas) as (keyof typeof placementSchemas)[]).map(name => ({
			name, schema: placementSchemas[name], handle: this.placements.handlers[name],
		}));
		return [...operations, { name: 'timeline', schema: placementTimelineRequestSchema, handle: this.placementTimeline.peerPage.bind(this.placementTimeline) },
			{ name: 'delete-reply', schema: { type: 'object', additionalProperties: false, required: ['actorId', 'canonicalUri', 'requestId'],
				properties: { actorId: { type: 'string', pattern: '^[a-zA-Z0-9]{1,32}$' }, canonicalUri: { type: 'string', maxLength: 512 }, requestId: { type: 'string', format: 'uuid' } } },
			handle: this.placementActions.peerDeleteReply.bind(this.placementActions) }];
	}

	private async limitAction(userId: string, key: string, max: number) {
		const factor = (await this.roles.getUserPolicies(userId)).rateLimitFactor;
		if (factor > 0 && await this.limiter.limit({ key, duration: 60000, max }, userId, factor)) throw new GridspaceLinkError('RATE_LIMITED');
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void): void {
		registerGridspacePeer(fastify, this.peer, async (key, ttlMs) => {
			return await this.redis.set(key, '1', 'PX', ttlMs, 'NX') === 'OK';
		}, (name, body) => this.links.peerAction(name, body), (name, noteId) => name === 'read' ? this.notes.read(noteId) : this.notes.sync(noteId), input => this.history.peerHistory(input), input => this.search.peerSearch(input),
		(name, input) => name === 'video' ? this.privateNotes.peerVideo(input, userId => this.limitAction(userId, 'gridspace/private-video', VIDEO_REQUESTS_PER_MINUTE))
			: name === 'collections' ? this.privateNotes.peerCollections(input) : name === 'timeline' ? this.privateNotes.peerTimeline(input) : name === 'notes' ? this.privateNotes.peerNotes(input) : name === 'file' ? this.privateNotes.peerFile(input) : this.links.peerPrivateGrant(name, input),
		input => this.replies.peerReply(input, async userId => {
			const factor = (await this.roles.getUserPolicies(userId)).rateLimitFactor;
			if (factor > 0 && await this.limiter.limit({ key: 'notes/create', duration: 3600000, max: 300 }, userId, factor)) throw new GridspaceLinkError('RATE_LIMITED');
		}), (action, input) => {
			if (action === 'changed') return this.notifications.receiveGuestHint(input.expectedRecipientId!);
			return action === 'references' ? this.notifications.peerReferences(input) : this.notifications.peer(action, input);
		},
		input => this.actions.peerAction(input, userId => this.limitAction(userId, 'gridspace/action', 60)),
		input => this.actions.peerUpload(input, userId => this.limitAction(userId, 'drive/files/create', 20)),
		input => this.reactions.peerRead(input), input => this.reactionDelivery.receive(input), noteIds => this.notes.readMany(noteIds), input => this.channels.peerList(input), input => this.channels.peerDelete(input), input => this.drive.peer(input), input => this.content.peer(input), input => this.sharedDrive.peer(input), input => this.managed.peer(input), input => this.channels.peerUpdate(input), input => this.noteMenus.peer(input, userId => this.limitAction(userId, 'gridspace/note-menu', 60)), input => this.publicNotes.local(input), input => this.reactionNotifications.receive(input), async input => {
			if (input.shared) await this.notes.sync(input.noteId);
			return this.timelinePeer.receive(input.noteId);
		}, () => this.timelinePeer.receiveChanges(), input => this.noteClips.peer(input), input => this.emojiSync.peer(input), { enabled: this.placements.enabled, routes: this.placementRoutes() }, input => this.musicStatus.peer(input), input => this.moderation.peerEmail(input));
		done();
	}
}
