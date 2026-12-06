/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { Packed } from '@/misc/json-schema.js';
import { MiUser } from '@/models/User.js';
import type { MiMeta } from '@/models/Meta.js';
import { MiGridspaceLink } from '@/models/Gridspace.js';
import { NowPlayingService } from '@/core/NowPlayingService.js';
import type { NowPlayingTrack } from '@/core/NowPlayingService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GridspaceLinkService } from './GridspaceLinkService.js';
import { readPeerListening, readPeerPlayback } from './music-status-protocol.js';
import type { ListeningItem, MusicStatusRequest, Playback } from './music-status-protocol.js';

type Viewer = { id: string } | null;
type Context = { ids: string[]; authenticated: boolean; valid: boolean };
type Listening = { user: Packed<'UserLite'>; track: NowPlayingTrack };

@Injectable()
export class GridspaceNowPlayingService {
	constructor(
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.config) private config: Config,
		@Inject(DI.meta) private meta: MiMeta,
		private playback: NowPlayingService,
		private users: UserEntityService,
		private links: GridspaceLinkService,
	) {}

	private get peerOrigin(): string | null {
		return this.config.gridspace?.enabled ? new URL(this.config.gridspace.peerUrl).origin : null;
	}

	private filter(context: Context) {
		const query = this.db.getRepository(MiUser).createQueryBuilder('user')
			.where('user.isSuspended = FALSE AND user.isDeleted = FALSE');
		if (!context.valid) query.andWhere('1=0');
		if (context.ids.length) {
			query.andWhere(`NOT EXISTS (SELECT 1 FROM blocking b WHERE
				(b."blockerId" = ANY(:musicViewers) AND b."blockeeId" = user.id) OR
				(b."blockeeId" = ANY(:musicViewers) AND b."blockerId" = user.id))`, { musicViewers: context.ids });
			query.andWhere(`NOT EXISTS (SELECT 1 FROM muting m WHERE m."muterId" = ANY(:musicViewers)
				AND m."muteeId" = user.id AND (m."expiresAt" IS NULL OR m."expiresAt" > CURRENT_TIMESTAMP))`, { musicViewers: context.ids });
		}
		return query;
	}

	private context(viewer: Viewer): Context {
		return { ids: viewer ? [viewer.id] : [], authenticated: viewer !== null, valid: viewer !== null || this.meta.ugcVisibilityForVisitor !== 'none' };
	}

	private async visibleLocal(ids: string[], context: Context, discovery = false): Promise<Set<string>> {
		if (!ids.length) return new Set();
		const query = this.localQuery(context).andWhere('user.id IN (:...musicIds)', { musicIds: ids });
		if (discovery) query.andWhere('user.isExplorable = TRUE');
		return new Set((await query.getMany()).map(user => user.id));
	}

	private async sourceContext(viewerId?: string): Promise<Context> {
		if (!viewerId) return { ids: [], authenticated: false, valid: this.meta.ugcVisibilityForVisitor !== 'none' };
		const origin = this.peerOrigin!;
		const visitor = await this.db.getRepository(MiUser).findOneBy({ uri: `${origin}/users/${viewerId}`, host: new URL(origin).host });
		if (visitor?.isDeleted || visitor?.isSuspended) return { ids: [], authenticated: true, valid: false };
		// Like peer history, only the signed server can assert its authenticated local visitor.
		const pairs = await this.db.getRepository(MiGridspaceLink).findBy({ peerOrigin: origin, peerUserId: viewerId, state: 'active' });
		return { ids: [...new Set([...(visitor ? [visitor.id] : []), ...pairs.map(pair => pair.localUserId)])], authenticated: true, valid: true };
	}

	private localQuery(context: Context) {
		const query = this.filter(context).andWhere('user.host IS NULL AND user.showNowPlaying = TRUE AND user.lastFmUsername IS NOT NULL');
		if (!context.authenticated) query.andWhere('user.requireSigninToViewContents = FALSE');
		return query;
	}

	private async localTracks(ids: string[], context: Context, discovery = false): Promise<Playback[]> {
		if (!ids.length) return [];
		const eligible = () => {
			const query = this.localQuery(context).andWhere('user.id IN (:...musicIds)', { musicIds: ids });
			return discovery ? query.andWhere('user.isExplorable = TRUE') : query;
		};
		const selected = await eligible().getMany();
		const tracks = await Promise.all(selected.map(async user => ({ userId: user.id, track: await this.playback.getTrack(user.lastFmUsername!) })));
		// Recheck publication and viewer filtering after the provider await.
		const allowed = new Set((await eligible().getMany()).map(user => user.id));
		return tracks.map(item => ({ ...item, track: allowed.has(item.userId) ? item.track : null }));
	}

	private async localListening(limit: number, context: Context, viewer: Viewer): Promise<Listening[]> {
		const selected = await this.localQuery(context).andWhere('user.isExplorable = TRUE')
			.orderBy('user.lastActiveDate', 'DESC', 'NULLS LAST').addOrderBy('user.id', 'DESC').limit(40).getMany();
		if (!selected.length) return [];
		const tracks = await this.localTracks(selected.map(user => user.id), context, true);
		return Promise.all(tracks.filter(item => item.track !== null).slice(0, limit).map(async item => ({
			user: await this.users.pack(selected.find(user => user.id === item.userId)!, viewer, { schema: 'UserLite' }), track: item.track!,
		})));
	}

	/** Invoked only by the signed peer route. No peer request recurses into the other server. */
	public async peer(input: MusicStatusRequest): Promise<object> {
		if (!this.peerOrigin) throw new Error('Music peer disabled');
		const context = await this.sourceContext(input.viewerId);
		if (input.userIds) {
			const items = await this.localTracks(input.userIds, context);
			const allowed = await this.visibleLocal(input.userIds, await this.sourceContext(input.viewerId));
			return { origin: new URL(this.config.url).origin, items: items.map(item => ({ ...item, track: allowed.has(item.userId) ? item.track : null })) };
		}
		const items = await this.localListening(input.limit!, context, null);
		const allowed = await this.visibleLocal(items.map(item => item.user.id), await this.sourceContext(input.viewerId), true);
		return { origin: new URL(this.config.url).origin, items: items.filter(item => allowed.has(item.user.id)).map(item => ({
			user: { id: item.user.id, username: item.user.username, name: item.user.name, avatarUrl: item.user.avatarUrl }, track: item.track,
		})) };
	}

	private canReadPeer(viewer: Viewer): boolean { return this.peerOrigin !== null && (viewer !== null || this.meta.ugcVisibilityForVisitor === 'all'); }

	private request(input: MusicStatusRequest): Promise<unknown> {
		return this.links.json('/gridspace/v1/music-status', input, true, 256 * 1024, Date.now() + 2500);
	}

	public async tracks(ids: string[], viewer: Viewer): Promise<Playback[]> {
		const nativeIds = ids.filter(id => !id.startsWith('gridspace:'));
		const context = this.context(viewer);
		const records = nativeIds.length ? await this.filter(context).andWhere('user.id IN (:...musicIds)', { musicIds: nativeIds }).getMany() : [];
		const local = this.localTracks(records.filter(user => user.host === null).map(user => user.id), context);
		const remote = async (): Promise<Playback[]> => {
			const origin = this.peerOrigin;
			if (!origin || !this.canReadPeer(viewer)) return [];
			const mapping = new Map<string, string>();
			for (const id of ids) if (id.startsWith('gridspace:')) mapping.set(id, id.slice('gridspace:'.length));
			for (const user of records) {
				if (user.host !== new URL(origin).host || !user.uri?.startsWith(`${origin}/users/`)) continue;
				const id = user.uri.slice(`${origin}/users/`.length);
				if (/^[a-zA-Z0-9]{1,32}$/.test(id)) mapping.set(user.id, id);
			}
			if (!mapping.size) return [];
			try {
				const requested = [...new Set(mapping.values())];
				const page = readPeerPlayback(await this.request({ userIds: requested, viewerId: viewer?.id }), origin, requested);
				const allowed = await this.allowedPeerAuthors([...mapping.values()], context);
				return [...mapping].map(([userId, sourceId]) => ({ userId, track: allowed.has(sourceId) ? page.find(item => item.userId === sourceId)?.track ?? null : null }));
			} catch { return []; }
		};
		const [localItems, peerItems] = await Promise.all([local, remote()]);
		const finalContext = this.context(viewer);
		const localAllowed = await this.visibleLocal(localItems.map(item => item.userId), finalContext);
		const peerIds = peerItems.map(item => item.userId.startsWith('gridspace:') ? item.userId.slice(10)
			: records.find(user => user.id === item.userId)!.uri!.slice(`${this.peerOrigin}/users/`.length));
		const peerAllowed = this.canReadPeer(viewer) && finalContext.valid ? await this.allowedPeerAuthors(peerIds, finalContext) : new Set<string>();
		const all = [...localItems.filter(item => localAllowed.has(item.userId)), ...peerItems.filter((_item, i) => peerAllowed.has(peerIds[i]))];
		return ids.map(userId => ({ userId, track: all.find(item => item.userId === userId)?.track ?? null }));
	}

	private async knownPeerAuthors(ids: string[]): Promise<MiUser[]> {
		if (!ids.length) return [];
		return this.db.getRepository(MiUser).findBy({ host: new URL(this.peerOrigin!).host, uri: In(ids.map(id => `${this.peerOrigin}/users/${id}`)) });
	}

	private async allowedPeerAuthors(ids: string[], context: Context): Promise<Set<string>> {
		const known = await this.knownPeerAuthors(ids);
		const allowed = known.length ? new Set((await this.filter(context).andWhere('user.id IN (:...musicIds)', { musicIds: known.map(user => user.id) }).getMany()).map(user => user.id)) : new Set<string>();
		return new Set(ids.filter(id => { const user = known.find(row => row.uri === `${this.peerOrigin}/users/${id}`); return !user || allowed.has(user.id); }));
	}

	private async remoteListening(limit: number, viewer: Viewer): Promise<Listening[]> {
		const origin = this.peerOrigin;
		if (!origin || !this.canReadPeer(viewer)) return [];
		try {
			const items: ListeningItem[] = readPeerListening(await this.request({ limit, viewerId: viewer?.id }), origin, limit);
			const ids = items.map(item => item.user.id);
			const known = await this.knownPeerAuthors(ids);
			const allowed = await this.allowedPeerAuthors(ids, this.context(viewer));
			return Promise.all(items.filter(item => allowed.has(item.user.id)).map(async item => {
				const mirror = known.find(user => user.uri === `${origin}/users/${item.user.id}`);
				const user: Packed<'UserLite'> = mirror ? await this.users.pack(mirror, viewer, { schema: 'UserLite' }) : {
					...item.user, id: `gridspace:${item.user.id}`, host: new URL(origin).host, avatarBlurhash: null,
					avatarDecorations: [], emojis: {}, onlineStatus: 'unknown',
				};
				return { user: { ...user, hasMusicStatus: true }, track: item.track };
			}));
		} catch { return []; }
	}

	public async listening(limit: number, viewer: Viewer): Promise<Listening[]> {
		const [local, remote] = await Promise.all([this.localListening(limit, this.context(viewer), viewer), this.remoteListening(limit, viewer)]);
		const origin = this.peerOrigin;
		const mirrorIds = remote.filter(item => !item.user.id.startsWith('gridspace:')).map(item => item.user.id);
		const known = mirrorIds.length ? await this.db.getRepository(MiUser).findBy({ id: In(mirrorIds) }) : [];
		const sourceIdOf = (item: Listening) => item.user.id.startsWith('gridspace:') ? item.user.id.slice(10)
			: known.find(user => user.id === item.user.id)?.uri?.slice(`${origin}/users/`.length);
		const sourceIds = remote.map(sourceIdOf).filter((id): id is string => id !== undefined);
		const pairs = origin && sourceIds.length ? await this.db.getRepository(MiGridspaceLink).findBy({ peerOrigin: origin, peerUserId: In(sourceIds), state: 'active' }) : [];
		const finalContext = this.context(viewer);
		const allowedLocal = await this.visibleLocal(local.map(item => item.user.id), finalContext, true);
		const visible = local.filter(item => allowedLocal.has(item.user.id));
		const allowedRemote = this.canReadPeer(viewer) && finalContext.valid ? await this.allowedPeerAuthors(sourceIds, finalContext) : new Set<string>();
		const localIds = new Set(visible.map(item => item.user.id));
		const distinct = remote.filter(item => {
			const sourceId = sourceIdOf(item);
			if (!sourceId || !allowedRemote.has(sourceId)) return false;
			return !pairs.some(pair => pair.peerUserId === sourceId && localIds.has(pair.localUserId));
		});
		return Array.from({ length: Math.max(visible.length, distinct.length) }, (_, index) => [visible[index], distinct[index]])
			.flat().filter((item): item is Listening => item !== undefined).slice(0, limit);
	}
}
