/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { loadConfig } from '@/config.js';
import { ExtendedReactionService } from '@/core/ExtendedReactionService.js';
import { NotePlacementService } from '@/core/NotePlacementService.js';
import { QueryService } from '@/core/QueryService.js';
import type { MiAccessToken } from '@/models/AccessToken.js';
import { MiNote } from '@/models/Note.js';
import { MiNoteReaction } from '@/models/NoteReaction.js';
import type { MiMeta } from '@/models/Meta.js';
import { MiUser, type MiLocalUser } from '@/models/User.js';
import { entities } from '@/postgres.js';
import Channels from '@/server/api/endpoints/gridspace/channels.js';
import PrivateNotes from '@/server/api/endpoints/gridspace/private-notes.js';
import { GridspaceActionService } from './GridspaceActionService.js';
import { GridspaceChannelService } from './GridspaceChannelService.js';
import { GridspaceLinkError, GridspaceLinkService } from './GridspaceLinkService.js';
import { GridspacePlacementService } from './GridspacePlacementService.js';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import { GridspaceSearchService } from './GridspaceSearchService.js';
import type { PrivateNote, PrivatePeerRequest } from './private-protocol.js';

const config = loadConfig();
const schema = 'private_channel_' + randomUUID().replaceAll('-', '');
const db = new DataSource({
	type: 'postgres', host: config.db.host, port: config.db.port, username: config.db.user, password: config.db.pass,
	database: config.db.db, schema, extra: { options: `-c search_path=${schema},public` }, entities,
});
const origin = 'https://source.test';
const client = 'https://client.test';
const viewer = { id: 'reader' } as MiLocalUser;
const token = { name: 'iOS', permission: ['read:gridspace-private'] } as MiAccessToken;
const channel = { mode: 'channel', channelId: 'main', limit: 10 };
const validate = (ids: string[]) => ({ ...channel, mode: 'validate', contextMode: 'channel', ids });

beforeAll(async () => {
	await db.initialize();
	await db.query(`CREATE SCHEMA "${schema}"`);
	await db.synchronize();
	await db.query(`INSERT INTO "user" (id, username, "usernameLower") VALUES ('author','author','author'), ('reader','reader','reader')`);
	await db.query(`INSERT INTO "user" (id, username, "usernameLower", host, uri) VALUES ('remote','author','author','client.test',$1 || '/users/author')`, [client]);
	await db.query(`INSERT INTO user_profile ("userId") VALUES ('reader')`);
	await db.query(`INSERT INTO channel (id, name) VALUES ('main','Main'), ('empty','Empty'), ('other','Other')`);
});

beforeEach(async () => {
	await db.query('DELETE FROM gridspace_channel_placement; DELETE FROM note_channel_placement; DELETE FROM note');
	// Older single-channel posts, two multi-channel posts and ordinary mirrors on both pages.
	await db.query(`INSERT INTO note (id, "userId", visibility, "channelId", "multiNoteKind", "includeDefault", "userHost", uri, "gridspaceShared", text)
		SELECT lpad(i::text, 2, '0'), CASE WHEN i IN (2,12) THEN 'remote' ELSE 'author' END,
			'public', CASE WHEN i NOT IN (2,3,11,12) THEN 'main' END,
			CASE WHEN i IN (3,11) THEN 'root' END, CASE WHEN i IN (3,11) THEN true END,
			CASE WHEN i IN (2,12) THEN 'client.test' END,
			CASE WHEN i = 12 THEN $1 || '/notes/a' WHEN i = 2 THEN $1 || '/notes/b/activity' END,
			i IN (2,12), 'fixture'
		FROM generate_series(1,13) i`, [client]);
	await db.query(`INSERT INTO note_channel_placement (id, "noteId", "channelId", "canonicalUri", "sortAt", state)
		SELECT gen_random_uuid(), n.id, c.id, $1 || '/notes/' || n.id, now(), 'active'
		FROM note n CROSS JOIN channel c WHERE (n.id IN ('03','11') AND c.id IN ('main','other')) OR (n.id='13' AND c.id='main')`, [origin]);
	await db.query(`INSERT INTO gridspace_channel_placement (id, "channelId", "canonicalUri", "sourceRevision", "targetRevision", "sortAt", state,
		version, attempts, "noteOrigin", "channelOrigin", "originNoteId", "authorUri", "authorOrigin", "includeDefault")
		SELECT gen_random_uuid(), 'main', $1 || '/notes/' || id, 1, 1, now(), 'active', gen_random_uuid(), 1, $1, $2, id, $1 || '/users/author', $1, true
		FROM (VALUES ('a'), ('b')) AS mirrors(id)`, [client, origin]);
	await db.query(`INSERT INTO note (id, "userId", visibility, "channelId") SELECT 'z' || i, 'author', 'public', 'other' FROM generate_series(1,600) i`);
});

afterAll(async () => {
	if (db.isInitialized) {
		await db.query(`DROP SCHEMA "${schema}" CASCADE`);
		await db.destroy();
	}
});

function fixture() {
	const meta = { blockedHosts: [] } as unknown as MiMeta;
	const repo = (name: string) => db.getRepository('Mi' + name);
	const queries = new QueryService(repo('UserProfile'), repo('Following'), repo('ChannelFollowing'), repo('Blocking'), repo('NoteThreadMuting'), repo('Muting'), repo('RenoteMuting'), meta, {} as never);
	const search = Object.assign(Object.create(GridspaceSearchService.prototype), { db, queries, meta, noteTime: '0' }) as GridspaceSearchService;
	const roles = { isModerator: async () => false };
	const peer = Object.assign(Object.create(GridspacePlacementService.prototype), { db, config: { url: origin }, roles });
	const notePlacements = Object.assign(Object.create(NotePlacementService.prototype), {
		db, config: { url: origin }, moduleRef: { get: (type: string) => type === 'GridspacePlacementService' ? peer : roles },
	}) as NotePlacementService;
	const auth = { assertSource: vi.fn(), source: vi.fn(async () => viewer) };
	const ids = { parse: () => ({ date: new Date(0) }) };
	const source = Object.assign(Object.create(GridspacePrivateService.prototype), {
		db, meta, ids, search, notePlacements, channelAuth: auth, peer: { origin, peerOrigin: client },
		users: { pack: async () => ({}) }, emojiUrls: async () => ({}),
		extendedReactions: { show: async (ids: string[]) => ids.map(noteId => ({ noteId, reactions: {} })) },
	}) as GridspacePrivateService;
	const channels = Object.assign(Object.create(GridspaceChannelService.prototype), {
		db, ids, auth, config: { url: origin }, channels: { pack: async () => ({}) },
	}) as GridspaceChannelService;
	// Exercise both app endpoints and the real cursor with an in-process peer and a test identity.
	const destination = { destination: async () => ({ credential: { channelActorId: viewer.id }, peerOrigin: origin, peerUserId: '', key: viewer.id, check: vi.fn() }) };
	const clientPeer = { origin: client, peerOrigin: origin, secret: Buffer.alloc(32) };
	const links = Object.assign(Object.create(GridspaceLinkService.prototype), {
		peer: clientPeer, json: (path: string, input: PrivatePeerRequest) => path === '/gridspace/v1/private/channels' ? channels.peerList(input) : source.peerNotes(input),
	}) as GridspaceLinkService;
	const reader = Object.assign(Object.create(GridspacePrivateService.prototype), {
		peer: clientPeer, links, channelAuth: destination, localActorChecker: async () => async () => true,
	}) as GridspacePrivateService;
	const list = new Channels(Object.assign(Object.create(GridspaceChannelService.prototype), { links, auth: destination }), links);
	const notes = new PrivateNotes(reader, links);
	const read = (input: object): Promise<{ notes: PrivateNote[]; cursor: string | null }> => notes.exec(input, viewer, token);
	return { list, read, search, auth, notePlacements, source };
}

function reactionFixture() {
	const { source, notePlacements } = fixture();
	const links = {
		authorizePrivate: async () => ({ localUserId: viewer.id, initiator: false }),
		hasActionScope: async () => true, hasChannelScope: async () => true, lockReplyAuthorization: vi.fn(),
	};
	const rows = db.getRepository(MiNoteReaction);
	// Exercise the real extended reaction and channel visibility code, with no federation or notifications.
	const reactions = {
		withReactionLock: (_user: string, _note: string, run: () => Promise<void>) => run(),
		prepareReaction: (user: MiLocalUser, note: MiNote, reaction: string) => ({
			reaction, create: () => rows.insert({ id: 'react', userId: user.id, noteId: note.id, reaction }),
		}),
		normalize: (value: string) => value,
		deleteUnlocked: (user: MiLocalUser, note: MiNote) => rows.delete({ userId: user.id, noteId: note.id }),
	};
	const extended = Object.assign(Object.create(ExtendedReactionService.prototype), {
		db, reactionService: reactions, noteEntityService: { isVisibleForMe: async () => true },
		globalEventService: { publishNoteStream: vi.fn() },
		reactionDelivery: { mutate: (_note: MiNote, run: (manager: EntityManager) => unknown) => run(db.manager) },
	});
	const prepareMutation = vi.fn(async (_user: MiLocalUser, note: MiNote) => note);
	const placementActions = {
		source: async () => ({ user: await db.getRepository(MiUser).findOneByOrFail({ id: 'remote' }), note: await db.getRepository(MiNote).findOneByOrFail({ id: '11' }) }),
	};
	Object.assign(source, { links, placementActions, extendedReactions: {
		show: (ids: string[], user: MiLocalUser) => Promise.all(ids.map(async noteId => ({
			noteId, reactions: {}, myReactions: (await rows.findBy({ userId: user.id, noteId })).map(r => r.reaction),
		}))),
	} });
	const service = Object.assign(Object.create(GridspaceActionService.prototype), {
		db, config: { url: origin }, links, reader: source, reactions, extended, placementActions, pairedReactions: { prepareMutation },
		channelAuth: { assertSource: vi.fn(), source: async () => viewer }, users: { getIdenticonUrl: () => '' },
	}) as GridspaceActionService;
	return { service, prepareMutation, notePlacements, rows };
}

test.each(['12', '11', '13'])('linked reactions keep the authorized ID, origin and placement for %s', async noteId => {
	const { service, prepareMutation, rows } = reactionFixture();
	const target = { noteId, channelId: 'main' };
	const prepared = await service.peerAction({ ...target, action: 'prepare' }, vi.fn());
	expect(prepared.canInteract).toBe(true);
	expect(prepared.account.uri).toBe(origin + '/users/reader');
	const request = { ...target, expectedActorUri: prepared.account.uri, reaction: '👍' };
	for (const action of ['add-reaction', 'remove-reaction', 'react', 'react'] as const) {
		const remove = action === 'react' && await rows.existsBy({ noteId });
		const result = await service.peerAction({ ...request, action, reaction: remove ? null : request.reaction }, vi.fn());
		expect(result.note).toMatchObject({ id: noteId, origin });
		if (noteId === '13') expect(result.note.channelId).toBe('main');
		else expect(result.note.channelPlacements).toContainEqual(expect.objectContaining({ origin, channelId: 'main', state: 'active' }));
		const added = action === 'add-reaction' || (action === 'react' && !remove);
		expect(await rows.existsBy({ noteId, userId: viewer.id, reaction: '👍' })).toBe(added);
		expect(result.note.myReactions).toEqual(added ? ['👍'] : []);
	}
	expect(prepareMutation).toHaveBeenCalledTimes(noteId === '12' ? 4 : 0);
});

test('a dedicated placement keeps its conversation, active channels and client actor through removal', async () => {
	const { service, rows } = reactionFixture();
	await db.query(`UPDATE note SET "includeDefault" = false, "localOnly" = true WHERE id = '11'`);
	const target = { noteId: '11', conversationUri: origin + '/notes/11', placementActorId: 'author' };
	const prepare = await service.peerAction({ ...target, action: 'prepare' }, vi.fn());
	expect(prepare.canInteract).toBe(true);
	expect(prepare.account.uri).toBe(client + '/users/author');
	const request = { ...target, reaction: '👍', expectedActorUri: prepare.account.uri };
	await expect(service.peerAction({ ...request, action: 'add-reaction', expectedActorUri: origin + '/users/reader' }, vi.fn()))
		.rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
	expect(await rows.count()).toBe(0);
	for (const action of ['add-reaction', 'remove-reaction'] as const) {
		const { note } = await service.peerAction({ ...request, action }, vi.fn());
		expect(note).toMatchObject({ id: target.noteId, origin, conversationUri: target.conversationUri, includeDefault: false });
		expect(note.channelPlacements?.filter(p => p.origin === origin && p.state === 'active').map(p => p.channelId).sort()).toEqual(['main', 'other']);
		expect(note.myReactions).toEqual(action === 'add-reaction' ? ['👍'] : []);
		expect(await rows.existsBy({ userId: 'remote', noteId: note.id })).toBe(action === 'add-reaction');
	}
});

test('rejects the wrong actor, channel, guest mirror, hidden placement or a removal during source authorization', async () => {
	const { service, prepareMutation, notePlacements, rows } = reactionFixture();
	const request = { action: 'add-reaction' as const, noteId: '12', channelId: 'main', expectedActorUri: origin + '/users/reader', reaction: '👍' };
	for (const patch of [{ expectedActorUri: undefined }, { expectedActorUri: origin + '/users/other' }, { channelId: 'other' },
		{ channelActorId: 'guest' }, { action: 'vote' as const, choice: 0 }]) {
		await expect(service.peerAction({ ...request, ...patch }, vi.fn())).rejects.toBeInstanceOf(GridspaceLinkError);
	}
	vi.spyOn(notePlacements, 'pack').mockResolvedValueOnce(new Map());
	await expect(service.peerAction(request, vi.fn())).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
	expect(prepareMutation).not.toHaveBeenCalled();
	prepareMutation.mockImplementationOnce(async (_viewer, note) => {
		await db.query("UPDATE gridspace_channel_placement SET state='removed' WHERE \"originNoteId\"='a'");
		return note;
	});
	await expect(service.peerAction(request, vi.fn())).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
	expect(prepareMutation).toHaveBeenCalledOnce();
	expect(await rows.count()).toBe(0);
});

test('a sparse channel bounds the visibility query to its own local IDs and an empty channel avoids it', async () => {
	const { read, search } = fixture();
	const calls = vi.spyOn(search, 'read');
	expect((await read({ ...channel, channelId: 'empty' })).notes).toEqual([]);
	expect(calls).not.toHaveBeenCalled();
	const page = await read(channel);
	const window = calls.mock.calls[0][0].getParameters().windowIds;
	expect(window).toEqual(Array.from({ length: 13 }, (_, i) => String(13 - i).padStart(2, '0')));
	expect(page.notes).toHaveLength(10);
	calls.mockClear();
	expect((await read({ ...channel, channelId: 'other' })).notes).toHaveLength(10);
	expect(calls.mock.calls[0][0].getParameters().windowIds).toHaveLength(512);
});

test('app search, cursor and validation keep active source placements for mirrors and multi-channel notes', async () => {
	const { list, read } = fixture();
	const result = await list.exec({ list: 'search', query: '', queryType: 'nameAndDescription', limit: 20 }, viewer, token);
	const channelId = result.channels.find((c: { id: string }) => c.id === 'main').id;
	const first = await read({ ...channel, channelId });
	expect(first.cursor).toBeTruthy();
	const second = await read({ ...channel, channelId, cursor: first.cursor });
	expect(second.cursor).toBeNull();
	const all = [...first.notes, ...second.notes];
	expect(all.map(n => n.id)).toEqual(Array.from({ length: 13 }, (_, i) => String(13 - i).padStart(2, '0')));
	expect([first.notes.length, second.notes.length]).toEqual([10, 3]);
	for (const page of [first, second]) {
		const checked = await read(validate(page.notes.map(n => n.id)));
		expect(checked.notes).toEqual(page.notes);
		for (const n of page.notes) {
			if (n.channelId !== channelId) expect(n.channelPlacements).toContainEqual(expect.objectContaining({ origin, channelId, state: 'active' }));
		}
	}
	expect(first.notes[1]).toMatchObject({ uri: client + '/notes/a', channelId: null });
	expect(second.notes[1]).toMatchObject({ uri: client + '/notes/b/activity', channelId: null });
	await expect(read({ ...channel, channelId: 'other', cursor: first.cursor })).rejects.toMatchObject({ info: { reason: 'INVALID_CURSOR' } });
});

test('validation withholds bodies without matching active evidence or after revocation', async () => {
	const { read, auth, notePlacements } = fixture();
	const pack = vi.spyOn(notePlacements, 'pack');
	pack.mockResolvedValueOnce(new Map());
	expect((await read(validate(['12']))).notes).toEqual([]);
	for (const patch of [{ origin: client }, { channelId: 'other' }, { state: 'removed' }]) {
		const placements = await notePlacements.pack(['12'], viewer);
		Object.assign(placements.get('12')![0], patch);
		pack.mockResolvedValueOnce(placements);
		expect((await read(validate(['12']))).notes).toEqual([]);
	}
	auth.source.mockResolvedValueOnce(viewer).mockRejectedValueOnce(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
	await expect(read(validate(['12']))).rejects.toMatchObject({ info: { reason: 'AUTHORIZATION_REVOKED' } });
});

test('recheck rejects a deleted note and placements removed during packing, even with another active channel', async () => {
	const { read, notePlacements } = fixture();
	const pack = notePlacements.pack.bind(notePlacements);
	vi.spyOn(notePlacements, 'pack').mockImplementationOnce(async (ids, user) => {
		const result = await pack(ids, user);
		await db.query(`UPDATE gridspace_channel_placement SET state='removed' WHERE "originNoteId"='a'`);
		await db.query(`UPDATE note_channel_placement SET state='removed' WHERE "channelId"='main' AND "noteId" IN ('11','13')`);
		await db.query(`DELETE FROM note WHERE id='10'`);
		return result;
	});
	const input = validate(['13', '12', '11', '10', 'z1']);
	expect((await read(input)).notes).toEqual([]);
	expect((await read(input)).notes).toEqual([]);
});
