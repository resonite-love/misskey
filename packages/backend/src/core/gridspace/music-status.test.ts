/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Column, DataSource, Entity, PrimaryColumn } from 'typeorm';
import { loadConfig } from '@/config.js';
import type { Config } from '@/config.js';
import { MiUser } from '@/models/User.js';
import type { MiMeta } from '@/models/Meta.js';
import type { NowPlayingService } from '@/core/NowPlayingService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GridspaceNowPlayingService } from './GridspaceNowPlayingService.js';
import type { GridspaceLinkService } from './GridspaceLinkService.js';

class MusicUser {
	id: string;
	host: string | null;
	uri: string | null;
	lastFmUsername: string | null;
	showNowPlaying: boolean;
	isExplorable: boolean;
	isSuspended: boolean;
	isDeleted: boolean;
	requireSigninToViewContents: boolean;
	lastActiveDate: Date | null;
}
Entity('user')(MusicUser);
PrimaryColumn('text')(MusicUser.prototype, 'id');
for (const name of ['host', 'uri', 'lastFmUsername']) Column('text', { nullable: true })(MusicUser.prototype, name);
for (const name of ['showNowPlaying', 'isExplorable']) Column('boolean', { default: true })(MusicUser.prototype, name);
for (const name of ['isSuspended', 'isDeleted', 'requireSigninToViewContents']) Column('boolean', { default: false })(MusicUser.prototype, name);
Column('timestamptz', { nullable: true })(MusicUser.prototype, 'lastActiveDate');

class MusicLink {
	localUserId: string;
	peerUserId: string;
	peerOrigin: string;
	state: string;
}
Entity('gridspace_link')(MusicLink);
PrimaryColumn('text')(MusicLink.prototype, 'localUserId');
for (const name of ['peerUserId', 'peerOrigin', 'state']) Column('text')(MusicLink.prototype, name);

const cfg = loadConfig();
const schema = `music_${randomUUID().replaceAll('-', '')}`;
const db = new DataSource({ type: 'postgres', host: cfg.db.host, port: cfg.db.port, username: cfg.db.user, password: cfg.db.pass,
	database: cfg.db.db, schema, extra: { options: `-c search_path=${schema},public` }, entities: [MusicUser, MusicLink] });
const peerOrigin = 'https://peer.example';
const track = { title: 'Song', artist: 'Artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' };
const peerUser = (id = 'source') => ({ id, username: id, name: null, avatarUrl: peerOrigin + '/avatar.png' });
const pack = vi.fn(async (user: { id: string; host?: string | null }) => ({ ...peerUser(user.id), host: user.host ?? null }));
const getTrack = vi.fn(async (_name: string) => track);
const json = vi.fn();
const meta = { ugcVisibilityForVisitor: 'all' } as MiMeta;
const config = { url: 'https://local.example', gridspace: { enabled: true, peerUrl: peerOrigin } } as Config;
// Use the production query builder against small fixture entities, without depending on unrelated user columns.
const repositories = { getRepository: (entity: unknown) => db.getRepository(entity === MiUser ? MusicUser : MusicLink) } as unknown as DataSource;
const service = new GridspaceNowPlayingService(repositories, config, meta, { getTrack } as unknown as NowPlayingService,
	{ pack } as unknown as UserEntityService, { json } as unknown as GridspaceLinkService);

beforeAll(async () => {
	await db.initialize();
	await db.query(`CREATE SCHEMA "${schema}"`);
	await db.synchronize();
	await db.query('CREATE TABLE blocking ("blockerId" text, "blockeeId" text)');
	await db.query('CREATE TABLE muting ("muterId" text, "muteeId" text, "expiresAt" timestamptz)');
});
afterAll(async () => {
	if (db.isInitialized) { await db.query(`DROP SCHEMA "${schema}" CASCADE`); await db.destroy(); }
});
beforeEach(async () => {
	await db.query('TRUNCATE "user", gridspace_link, blocking, muting');
	await db.getRepository(MusicUser).insert([
		{ id: 'local', host: null, lastFmUsername: 'private-lastfm-name' },
		{ id: 'mirror', host: 'peer.example', uri: peerOrigin + '/users/source' },
		{ id: 'other', host: 'other.example', uri: 'https://other.example/users/nope' },
	]);
	meta.ugcVisibilityForVisitor = 'all';
	getTrack.mockReset().mockResolvedValue(track);
	json.mockReset().mockResolvedValue({ origin: peerOrigin, items: [{ userId: 'source', track }] });
});

describe('paired current music', () => {
	test('resolves native mirrors and synthetic IDs only through the configured signed peer', async () => {
		const result = await service.tracks(['local', 'mirror', 'gridspace:source', 'other', 'missing'], { id: 'viewer' });
		expect(result).toEqual(['local', 'mirror', 'gridspace:source', 'other', 'missing'].map((userId, i) => ({ userId, track: i < 3 ? track : null })));
		expect(json).toHaveBeenCalledExactlyOnceWith('/gridspace/v1/music-status', { userIds: ['source'], viewerId: 'viewer' }, true, 256 * 1024, expect.any(Number));
		expect(getTrack).toHaveBeenCalledExactlyOnceWith('private-lastfm-name');
		expect(JSON.stringify(result)).not.toContain('private-lastfm-name');
	});

	test('a peer failure or invalid origin preserves local music and clears peer music', async () => {
		for (const response of [() => Promise.reject(new Error('offline')), () => Promise.resolve({ origin: 'https://evil.example', items: [] })]) {
			json.mockImplementationOnce(response);
			expect(await service.tracks(['local', 'mirror'], null)).toEqual([{ userId: 'local', track }, { userId: 'mirror', track: null }]);
		}
	});

	test('destination mutes and blocks suppress both native mirrors and synthetic aliases', async () => {
		for (const sql of [
			`INSERT INTO blocking VALUES ('viewer','mirror')`,
			`INSERT INTO blocking VALUES ('mirror','viewer')`,
			`INSERT INTO muting VALUES ('viewer','mirror',null)`,
			`INSERT INTO muting VALUES ('viewer','mirror',now()+interval '1 hour')`,
		]) {
			await db.query('TRUNCATE blocking, muting'); await db.query(sql);
			expect(await service.tracks(['mirror', 'gridspace:source'], { id: 'viewer' })).toEqual([
				{ userId: 'mirror', track: null }, { userId: 'gridspace:source', track: null },
			]);
		}
		await db.query('TRUNCATE muting'); await db.query(`INSERT INTO muting VALUES ('viewer','mirror',now()-interval '1 minute')`);
		expect((await service.tracks(['mirror'], { id: 'viewer' }))[0].track).toEqual(track);
	});

	test('signed source requests respect opt-out, sign-in requirements, suspension and deletion', async () => {
		await db.getRepository(MusicUser).update('local', { requireSigninToViewContents: true });
		expect(await service.peer({ userIds: ['local'] })).toEqual({ origin: config.url, items: [] });
		expect(await service.peer({ userIds: ['local'], viewerId: 'visitor' })).toEqual({ origin: config.url, items: [{ userId: 'local', track }] });
		for (const patch of [{ showNowPlaying: false }, { isSuspended: true }, { isDeleted: true }]) {
			await db.getRepository(MusicUser).update('local', { showNowPlaying: true, isSuspended: false, isDeleted: false, ...patch });
			expect(await service.peer({ userIds: ['local'], viewerId: 'visitor' })).toEqual({ origin: config.url, items: [] });
		}
	});

	test('source filters the peer visitor and linked local identities, including reverse blocks', async () => {
		await db.getRepository(MusicUser).insert({ id: 'visitorMirror', host: 'peer.example', uri: peerOrigin + '/users/visitor' });
		await db.getRepository(MusicLink).insert({ localUserId: 'linkedViewer', peerUserId: 'visitor', peerOrigin, state: 'active' });
		for (const sql of [
			`INSERT INTO blocking VALUES ('local','visitorMirror')`,
			`INSERT INTO blocking VALUES ('linkedViewer','local')`,
			`INSERT INTO muting VALUES ('visitorMirror','local',null)`,
		]) {
			await db.query('TRUNCATE blocking, muting'); await db.query(sql);
			expect(await service.peer({ userIds: ['local'], viewerId: 'visitor' })).toEqual({ origin: config.url, items: [] });
		}
	});

	test('publication revoked while Last.fm is pending is not returned or discovered', async () => {
		getTrack.mockImplementationOnce(async () => { await db.getRepository(MusicUser).update('local', { showNowPlaying: false }); return track; });
		expect(await service.peer({ userIds: ['local'] })).toEqual({ origin: config.url, items: [{ userId: 'local', track: null }] });
		await db.getRepository(MusicUser).update('local', { showNowPlaying: true });
		getTrack.mockImplementationOnce(async () => { await db.getRepository(MusicUser).update('local', { isExplorable: false }); return track; });
		expect(await service.peer({ limit: 10 })).toEqual({ origin: config.url, items: [] });
	});

	test('anonymous requests respect each server visitor policy and never assert a visitor', async () => {
		meta.ugcVisibilityForVisitor = 'none';
		expect(await service.peer({ userIds: ['local'] })).toEqual({ origin: config.url, items: [] });
		expect((await service.tracks(['local'], null))[0].track).toBeNull();
		expect((await service.tracks(['mirror'], null))[0].track).toBeNull();
		expect(await service.listening(10, null)).toEqual([]);
		expect(json).not.toHaveBeenCalled();
	});

	test('a local publication change while waiting for the peer is checked before returning', async () => {
		const original = service['localTracks'];
		let localComplete!: () => void;
		const completed = new Promise<void>(resolve => { localComplete = resolve; });
		service['localTracks'] = async (...args) => { const result = await original.apply(service, args); localComplete(); return result; };
		json.mockImplementationOnce(async () => {
			await completed;
			await db.getRepository(MusicUser).update('local', { showNowPlaying: false });
			return { origin: peerOrigin, items: [{ userId: 'source', track }] };
		});
		try {
			expect(await service.tracks(['local', 'mirror'], null)).toEqual([{ userId: 'local', track: null }, { userId: 'mirror', track }]);
		} finally { service['localTracks'] = original; }
	});

	test('a visitor-policy change during peer retrieval clears both contributions', async () => {
		json.mockImplementationOnce(async () => {
			meta.ugcVisibilityForVisitor = 'none';
			return { origin: peerOrigin, items: [{ userId: 'source', track }] };
		});
		expect(await service.tracks(['local', 'mirror'], null)).toEqual([{ userId: 'local', track: null }, { userId: 'mirror', track: null }]);
	});

	test('widget interleaves servers, deduplicates active linked accounts and respects discovery opt-out', async () => {
		await db.getRepository(MusicLink).insert({ localUserId: 'local', peerUserId: 'source', peerOrigin, state: 'active' });
		json.mockResolvedValue({ origin: peerOrigin, items: ['source', 'second'].map(id => ({ user: peerUser(id), track })) });
		expect((await service.listening(10, null)).map(item => item.user.id)).toEqual(['local', 'gridspace:second']);
		await db.getRepository(MusicUser).update('local', { isExplorable: false });
		expect((await service.listening(10, null)).map(item => item.user.id)).toEqual(['mirror', 'gridspace:second']);
		await db.query(`INSERT INTO blocking VALUES ('viewer','mirror')`);
		expect((await service.listening(10, { id: 'viewer' })).map(item => item.user.id)).toEqual(['gridspace:second']);
	});
});
