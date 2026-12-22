/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { ApiError } from '@/server/api/error.js';
import { expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '@/config.js';
import { entities } from '@/postgres.js';
import { IdService } from '@/core/IdService.js';
import { RoleService } from '@/core/RoleService.js';
import type { ModuleRef } from '@nestjs/core';
import type { Config } from '@/config.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import NoteState from '@/server/api/endpoints/notes/state.js';
import { GridspaceLinkError } from './GridspaceLinkService.js';
import type { MiGridspaceLink } from '@/models/Gridspace.js';
import { MiClip } from '@/models/Clip.js';
import { GridspaceNoteMenuService } from './GridspaceNoteMenuService.js';
import type { GridspacePrivateService } from './GridspacePrivateService.js';
import type { GridspaceLinkService } from './GridspaceLinkService.js';
import type { NoteMenuPeerRequest } from './note-menu-protocol.js';

function fixture() {
 const db = mockDeep<DataSource>(), modules = mockDeep<ModuleRef>();
 const links = mockDeep<GridspaceLinkService>(), reader = mockDeep<GridspacePrivateService>();
 const user = { id: 'old', host: null } as MiLocalUser;
 const repo = { findOneBy: vi.fn(async () => user), existsBy: vi.fn(async () => false) };
 db.getRepository.mockReturnValue(repo as never); db.manager.getRepository.mockReturnValue(repo as never);
 db.transaction.mockImplementation((async (work: (manager: unknown) => unknown) => work(db.manager)) as never);
 links.authorizePrivate.mockResolvedValue({ localUserId: 'old' } as MiGridspaceLink);
 links.hasActionScope.mockResolvedValue(true);
 links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old' } as MiGridspaceLink);
 links.privateCredential.mockReturnValue({ accessToken: 'secret', linkId: 'link' });
 reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'author', channelId: null } as never);
 reader.notes.mockResolvedValue({ notes: [{ id: 'note' }] } as never);
 const native = vi.fn(async (path: string) => path === 'ep:notes/state' ? { isFavorited: false, isMutedThread: false } : path === 'ep:clips/list' ? [{ id: 'clip', name: 'Private', secret: 'not forwarded' }] : undefined);
 const execute = vi.fn((..._args: unknown[]) => undefined);
 modules.get.mockImplementation(((path: string) => ({ exec: async (...args: unknown[]) => { execute(path, ...args); return native(path); } })) as never);
 const service = new GridspaceNoteMenuService(db, { url: 'https://r.example', gridspace: { enabled: true, peerUrl: 'https://r.example' } } as Config, links, reader, modules);
 const input = { action: 'favorite', noteId: 'note', expectedActorUri: 'https://r.example/users/old' } as NoteMenuPeerRequest;
 return { service, db, repo, links, reader, modules, native, execute, user, input };
}

test('uses the source identity and checks authorization under a lock before mutating', async () => {
 const f = fixture();
 const result = await f.service.peer(f.input, async () => {});
 expect(result.isFavorited).toBe(true);
 expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
 expect(f.execute).toHaveBeenCalledWith('ep:notes/favorites/create', { noteId: 'note' }, f.user, null);
});

test.each(['actor', 'scope', 'visibility', 'revocation'] as const)('rejects %s failure before a mutation', async reason => {
 const f = fixture();
 if (reason === 'actor') f.input.expectedActorUri = 'https://r.example/users/other';
 if (reason === 'scope') f.links.hasActionScope.mockResolvedValue(false);
 if (reason === 'visibility') f.reader.readableSourceNote.mockResolvedValue(null);
 if (reason === 'revocation') f.links.lockReplyAuthorization.mockRejectedValue(Error('revoked'));
 await expect(f.service.peer(f.input, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:notes/favorites/create')).toBe(false);
});

test('lists only the native source-account clips without exposing extra fields', async () => {
 const f = fixture();
 const result = await f.service.peer({ ...f.input, action: 'clips' }, async () => {});
 expect(result.clips).toEqual([{ id: 'clip', name: 'Private' }]);
 expect(f.execute).toHaveBeenCalledWith('ep:clips/list', { limit: 100 }, f.user, null);
});

function privateClipFixture() {
 const f = fixture();
 f.links.authorizePrivate.mockResolvedValue({ localUserId: 'old', privateMutualReady: true, privateMutualGrantId: 'pair' } as MiGridspaceLink);
 const post = { id: 'note', userId: 'author', visibility: 'public', channelId: 'channel' };
 f.reader.readableSourceNote.mockResolvedValue(post as never);
 const request = { ...f.input, channelId: 'channel', action: 'clip-add-private' as const, clipId: 'mine' };
 return { ...f, post, request };
}

test('the private clip check holds a database lock through the native insert', async () => {
 const f = privateClipFixture();
 const config = loadConfig();
 const schema = 'menu_' + randomUUID().replaceAll('-', '');
 const db = new DataSource({ type: 'postgres', host: config.db.host, port: config.db.port, username: config.db.user, password: config.db.pass,
  database: config.db.db, schema, extra: { options: `-c search_path=${schema},public` }, entities });
 await db.initialize();
 try {
  await db.query(`CREATE SCHEMA "${schema}"`);
  await db.query('CREATE TABLE channel (id varchar PRIMARY KEY, "allowRenoteToExternal" boolean, "isArchived" boolean)');
  await db.query('CREATE TABLE clip (id varchar PRIMARY KEY, "userId" varchar, "isPublic" boolean)');
  await db.query("INSERT INTO channel VALUES ('channel',true,false)");
  await db.query("INSERT INTO clip VALUES ('mine','old',false),('other','someone',false),('published','old',true)");
  f.db.transaction.mockImplementation(((work: (manager: EntityManager) => Promise<void>) => db.transaction(work)) as never);
  for (const clipId of ['other', 'published', 'gone']) {
   await expect(f.service.peer({ ...f.request, clipId }, async () => {})).rejects.toThrow('ACTION_REJECTED');
  }
  expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/add-note')).toBe(false);
  f.native.mockImplementation((async (path: string) => {
   if (path === 'ep:notes/state') return { isFavorited: false, isMutedThread: false };
   if (path === 'ep:clips/add-note') {
    await expect(db.query("SELECT id FROM clip WHERE id='mine' FOR UPDATE NOWAIT")).rejects.toMatchObject({ code: '55P03' });
   }
  }) as never);
  await f.service.peer(f.request, async () => {});
  expect(f.execute).toHaveBeenCalledWith('ep:clips/add-note', { noteId: 'note', clipId: 'mine' }, f.user, null);
  await db.query('UPDATE clip SET "isPublic"=true');
  await expect(f.service.peer(f.request, async () => {})).rejects.toThrow('ACTION_REJECTED');

  await db.query('ALTER TABLE clip ADD "lastClippedAt" timestamptz, ADD name text, ADD description text');
  await db.query('CREATE TABLE note (id varchar PRIMARY KEY, "clippedCount" int DEFAULT 0)');
  await db.query('CREATE TABLE clip_note (id varchar PRIMARY KEY, "clipId" varchar REFERENCES clip, "noteId" varchar REFERENCES note)');
  const get = f.modules.get.getMockImplementation()!;
  const policies = { clipLimit: 3, noteEachClipsLimit: 1 };
  const gen = vi.fn().mockReturnValueOnce('created').mockReturnValueOnce('item').mockReturnValueOnce('rollback').mockReturnValueOnce('item');
  f.modules.get.mockImplementation(((key: unknown) => key === IdService ? { gen } : key === RoleService ? { getUserPolicies: async () => policies } : get(key as never)) as never);
  const request = { ...f.request, action: 'clip-create-private' as const, name: 'New' };
  await db.query("INSERT INTO note VALUES ('note',0)");
  await f.service.peer(request, async () => {});
  expect(await db.query('SELECT "userId", "isPublic" FROM clip WHERE id=\'created\'')).toEqual([{ userId: 'old', isPublic: false }]);
  expect(await db.query('SELECT "clippedCount" FROM note')).toEqual([{ clippedCount: 1 }]);
  await expect(f.service.peer(request, async () => {})).rejects.toThrow('ACTION_REJECTED');
  policies.clipLimit = 4;
  // Force the item insertion to fail after the clip was inserted.
  await expect(f.service.peer(request, async () => {})).rejects.toMatchObject({ code: '23505' });
  expect(await db.query("SELECT id FROM clip WHERE id='rollback'")).toEqual([]);
  expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/delete')).toBe(false);
 } finally {
  await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await db.destroy();
 }
});

test.each(['public', 'grant', 'moved', 'archived', 'lock'] as const)('private clip request rejects %s before adding', async condition => {
 const f = privateClipFixture();
 if (condition === 'public') Object.assign(f.request, { isPublic: true });
 if (condition === 'grant') f.links.authorizePrivate.mockResolvedValue({ localUserId: 'old' } as MiGridspaceLink);
 if (condition === 'moved') f.reader.readableSourceNote.mockResolvedValueOnce(f.post as never).mockResolvedValueOnce({ ...f.post, channelId: 'different' } as never);
 if (condition === 'archived') f.db.manager.findOne.mockResolvedValue(null);
 if (condition === 'lock') f.links.lockReplyAuthorization.mockRejectedValue(new Error('revoked'));
 await expect(f.service.peer(f.request, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/add-note')).toBe(false);
});

test('only allows removing from a clip owned by the source account', async () => {
 const f = fixture();
 await expect(f.service.peer({ ...f.input, action: 'clip-remove', clipId: 'foreign' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/remove-note')).toBe(false);
 f.db.manager.getRepository.mockImplementation(((entity: unknown) => entity === MiClip ? { existsBy: vi.fn(async () => true) } : f.repo) as never);
 await f.service.peer({ ...f.input, action: 'clip-remove', clipId: 'owned' }, async () => {});
 expect(f.execute).toHaveBeenCalledWith('ep:clips/remove-note', { noteId: 'note', clipId: 'owned' }, f.user, null);
});

test.each(['delete', 'pin', 'unpin'] as const)('does not grant source moderator privileges for %s', async action => {
 const f = fixture();
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow();
});

test('deletes an own source note using the source account and rechecks the grant under the lock', async () => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'old', channelId: null } as never);
 const result = await f.service.peer({ ...f.input, action: 'delete' }, async () => {});
 expect(result.deleted).toBe(true);
 expect(f.links.lockReplyAuthorization).toHaveBeenCalled();
 expect(f.execute).toHaveBeenCalledWith('ep:notes/delete', { noteId: 'note' }, f.user, null);
 expect(f.links.authorizePrivate).toHaveBeenCalledTimes(2);
});

test.each(['actor', 'scope', 'lock'] as const)('does not delete an own source note after %s changes', async reason => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValue({ id: 'note', userId: 'old', channelId: null } as never);
 if (reason === 'actor') f.input.expectedActorUri = 'https://r.example/users/other';
 if (reason === 'scope') f.links.hasActionScope.mockResolvedValue(false);
 if (reason === 'lock') f.links.lockReplyAuthorization.mockRejectedValue(new GridspaceLinkError('AUTHORIZATION_REVOKED'));
 await expect(f.service.peer({ ...f.input, action: 'delete' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:notes/delete')).toBe(false);
});

test.each(['', '/activity'])('offers a source delete target only for the linked author (%s)', async suffix => {
 const f = fixture();
 f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: 'encrypted' } as MiGridspaceLink);
 f.repo.existsBy.mockResolvedValue(true);
 const note = { uri: 'https://r.example/notes/source' + suffix, userHost: 'r.example', userId: 'remote', channelId: null } as MiNote;
 expect(await f.service.deleteTarget(f.user, note)).toEqual({ noteId: 'source', actorUri: 'https://r.example/users/old' });
 expect(f.repo.existsBy).toHaveBeenLastCalledWith({ id: 'remote', host: 'r.example', uri: 'https://r.example/users/old', isSuspended: false, isDeleted: false });
 expect(f.links.json).not.toHaveBeenCalled();
});

test.each(['local', 'author', 'unlinked', 'grant', 'host', 'uri'] as const)('omits the source deletion hint for %s notes', async reason => {
 const f = fixture();
 f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: 'encrypted' } as MiGridspaceLink);
 f.repo.existsBy.mockResolvedValue(reason !== 'author');
 const note = { uri: 'https://r.example/notes/source', userHost: 'r.example', userId: 'remote' } as MiNote;
 if (reason === 'local') note.userHost = null;
 if (reason === 'unlinked') f.links.privateLink.mockRejectedValue(new GridspaceLinkError('LINK_REVOKED'));
 if (reason === 'grant') f.links.privateLink.mockResolvedValue({ peerOrigin: 'https://r.example', peerUserId: 'old', privateTokenCipher: null } as MiGridspaceLink);
 if (reason === 'host') note.userHost = 'other.example';
 if (reason === 'uri') note.uri = 'https://other.example/notes/source';
 expect(await f.service.deleteTarget(f.user, note)).toBeUndefined();
 expect(f.links.json).not.toHaveBeenCalled();
});

test('notes/state keeps native state and returns the advisory linked deletion target', async () => {
 const f = fixture();
 const note = { id: 'copy', userId: 'remote', userHost: 'r.example', uri: 'https://r.example/notes/source' } as MiNote;
 const notes = { findOneByOrFail: vi.fn(async () => note) };
 const favorites = { count: vi.fn(async () => 1) }, mutings = { count: vi.fn(async () => 0) };
 const target = { noteId: 'source', actorUri: 'https://r.example/users/old' };
 const menu = { deleteTarget: vi.fn(async () => target) };
 const endpoint = new NoteState(notes as never, mutings as never, favorites as never, menu as never);
 expect(await endpoint.exec({ noteId: 'copy' }, f.user, null)).toEqual({ isFavorited: true, isMutedThread: false, gridspaceDeleteTarget: target });
 expect(menu.deleteTarget).toHaveBeenCalledWith(f.user, note);
});

test('does not forward browser credentials or operate on a locally unreadable note', async () => {
 const f = fixture();
 f.links.json.mockResolvedValue({ actorUri: 'https://r.example/users/old' });
 await f.service.menu(f.user, { ...f.input, accessToken: 'attacker', localUserId: 'other' } as never);
 expect(f.links.json).toHaveBeenCalledWith('/gridspace/v1/private/note-menu', expect.objectContaining({ accessToken: 'secret' }));
 expect(f.links.json.mock.calls[0][1]).not.toHaveProperty('localUserId', 'other');
 f.links.json.mockClear(); f.reader.notes.mockResolvedValue({ notes: [] } as never);
 await expect(f.service.menu(f.user, f.input)).rejects.toThrow(); expect(f.links.json).not.toHaveBeenCalled();
});

test.each(['state', 'clips'] as const)('rechecks the grant after reading %s', async action => {
 const f = fixture();
 f.links.authorizePrivate.mockResolvedValueOnce({ localUserId: 'old' } as MiGridspaceLink).mockRejectedValue(Error('revoked'));
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow('revoked');
});

test.each(['state', 'clips'] as const)('rechecks note visibility after reading %s', async action => {
 const f = fixture();
 f.reader.readableSourceNote.mockResolvedValueOnce({ id: 'note', userId: 'author', channelId: null } as never).mockResolvedValue(null);
 await expect(f.service.peer({ ...f.input, action }, async () => {})).rejects.toThrow();
});

test('clip chooser requires action permission', async () => {
 const f = fixture(); f.links.hasActionScope.mockResolvedValue(false);
 await expect(f.service.peer({ ...f.input, action: 'clips' }, async () => {})).rejects.toThrow();
 expect(f.execute.mock.calls.some(([path]) => path === 'ep:clips/list')).toBe(false);
});

test('an already desired favorite returns the requested state', async () => {
 const f = fixture();
 f.native.mockImplementation(async path => {
  if (path === 'ep:notes/state') return { isFavorited: false, isMutedThread: false };
  if (path === 'ep:notes/favorites/create') throw new ApiError({ message: 'Already', code: 'ALREADY_FAVORITED', id: 'duplicate' });
  return undefined;
 });
 expect((await f.service.peer(f.input, async () => {})).isFavorited).toBe(true);
});

test('a new clip is removed if adding its first note fails', async () => {
 const f = fixture();
 f.native.mockImplementation(async path => {
  if (path === 'ep:notes/state') return { isFavorited: false, isMutedThread: false };
  if (path === 'ep:clips/create') return { id: 'created' };
  if (path === 'ep:clips/add-note') throw Error('write failed');
  return undefined;
 });
 await expect(f.service.peer({ ...f.input, action: 'clip-create', name: 'New' }, async () => {})).rejects.toThrow('write failed');
 expect(f.execute).toHaveBeenCalledWith('ep:clips/delete', { clipId: 'created' }, f.user, null);
});
