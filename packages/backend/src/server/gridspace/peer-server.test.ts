/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import fastifyRawBody from 'fastify-raw-body';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createGridspaceHeaders, GRIDSPACE_HANDSHAKE_PATH, GRIDSPACE_NONCE_TTL_MS, resolveGridspaceConfig } from '@/core/gridspace/peer-protocol.js';
import { channelRepliesCapability, linkedChannelPreferencesCapability, originPlacementCapability, placementSchemas } from '@/core/gridspace/placement-protocol.js';
import { registerGridspacePeer } from './peer-server.js';
import type { FastifyInstance } from 'fastify';
import type { ClaimGridspaceNonce } from './peer-server.js';

const source = { enabled: true, communityId: 'lab', keyId: 'v1', secretEnv: 'GRIDSPACE_TEST_KEY', peerUrl: 'https://r.example' };
const env = { GRIDSPACE_TEST_KEY: randomBytes(32).toString('base64') };
const g = resolveGridspaceConfig(source, 'https://g.example', env)!;
const r = resolveGridspaceConfig({ ...source, peerUrl: g.origin }, source.peerUrl, env)!;
const servers: FastifyInstance[] = [];

async function server(enabled = true, claim?: ClaimGridspaceNonce, action?: Parameters<typeof registerGridspacePeer>[3], notes?: Parameters<typeof registerGridspacePeer>[4], history?: Parameters<typeof registerGridspacePeer>[5], search?: Parameters<typeof registerGridspacePeer>[6], replyAction?: Parameters<typeof registerGridspacePeer>[8], reactions?: Parameters<typeof registerGridspacePeer>[12], reactionUpdates?: Parameters<typeof registerGridspacePeer>[13], readNotes?: Parameters<typeof registerGridspacePeer>[14], channelUpdate?: Parameters<typeof registerGridspacePeer>[21], privateAction?: Parameters<typeof registerGridspacePeer>[7], notifications?: Parameters<typeof registerGridspacePeer>[9], reactionNotification?: Parameters<typeof registerGridspacePeer>[24]) {
	const app = Fastify();
	servers.push(app);
	const used = new Set<string>();
	await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
	await app.register(async child => {
		registerGridspacePeer(child, enabled ? r : null, claim ?? (async (key, ttl) => {
			expect(ttl).toBe(GRIDSPACE_NONCE_TTL_MS);
			if (used.has(key)) return false;
			used.add(key);
			return true;
		}), action, notes, history, search, privateAction, replyAction, notifications, undefined, undefined, reactions, reactionUpdates, readNotes, undefined, undefined, undefined, undefined, undefined, undefined, channelUpdate, undefined, undefined, reactionNotification);
	}, { prefix: '/gridspace/v1' });
	return app;
}

function request(protocolVersion = 1) {
	const body = Buffer.from(JSON.stringify({ protocolVersion }));
	return { method: 'POST' as const, url: GRIDSPACE_HANDSHAKE_PATH, payload: body, headers: createGridspaceHeaders(g, 'POST', GRIDSPACE_HANDSHAKE_PATH, body) };
}

afterEach(async () => {
	await Promise.all(servers.splice(0).map(app => app.close()));
});

test('sync defers unshareable references without acknowledging delivery or hiding actual failures', async () => {
	const notes = vi.fn(async () => { throw Object.assign(new Error('Reference unavailable'), { code: 'NOTE_REFERENCE_UNAVAILABLE' }); });
	const app = await server(true, undefined, undefined, notes);
	const payload = Buffer.from(JSON.stringify({ noteId: 'note' }));
	const inject = (name: string) => {
		const url = '/gridspace/v1/notes/' + name;
		return app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
	};
	const deferred = await inject('sync');
	expect(deferred.statusCode).toBe(409);
	expect(deferred.json()).toEqual({ error: 'PEER_NOTE_DEFERRED' });
	expect((await inject('read')).statusCode).toBe(503);
	notes.mockRejectedValue(new Error('Actual failure'));
	expect((await inject('sync')).statusCode).toBe(503);
});

test('paired music reads require a fresh signature, validate bounded inputs and advertise support', async () => {
	const music = vi.fn(async () => ({ origin: r.origin, items: [] }));
	const app = Fastify(); servers.push(app);
	const used = new Set<string>();
	await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
	await app.register(async child => {
		const handlers = new Array(28).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
		handlers[27] = music;
		registerGridspacePeer(child, r, async key => { if (used.has(key)) return false; used.add(key); return true; }, ...handlers);
	}, { prefix: '/gridspace/v1' });
	expect((await app.inject(request())).json().features).toContain('music-status-v1');
	const url = '/gridspace/v1/music-status';
	const payload = Buffer.from(JSON.stringify({ userIds: ['source'], viewerId: 'viewer' }));
	expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
	const headers = createGridspaceHeaders(g, 'POST', url, payload);
	const result = await app.inject({ method: 'POST', url, payload, headers });
	expect(result.statusCode).toBe(200);
	expect(result.headers['cache-control']).toBe('no-store');
	expect(music).toHaveBeenCalledExactlyOnceWith({ userIds: ['source'], viewerId: 'viewer' });
	expect((await app.inject({ method: 'POST', url, payload, headers })).statusCode).toBe(409);
	for (const input of [{}, { limit: 21 }, { userIds: [] }, { userIds: ['source', 'source'] }, { userIds: ['../bad'] }, { userIds: ['source'], limit: 1 }, { limit: 1, viewerId: 'gridspace:visitor' }, { userIds: Array.from({ length: 41 }, (_, i) => `user${i}`) }]) {
		const body = Buffer.from(JSON.stringify(input));
		expect((await app.inject({ method: 'POST', url, payload: body, headers: createGridspaceHeaders(g, 'POST', url, body) })).statusCode).toBe(400);
	}
	expect(music).toHaveBeenCalledTimes(1);
	music.mockRejectedValueOnce(new Error('provider failed'));
	const body = Buffer.from(JSON.stringify({ limit: 1 }));
	expect((await app.inject({ method: 'POST', url, payload: body, headers: createGridspaceHeaders(g, 'POST', url, body) })).statusCode).toBe(503);
});

describe('GridSpace channel actions', () => {
	test('preserves absent notification consent as a signed peer error', async () => {
		const notifications = vi.fn(async () => { throw Object.assign(new Error('Notification consent absent'), { code: 'NOTIFICATIONS_NOT_GRANTED' }); });
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, notifications);
		const url = '/gridspace/v1/notifications/references';
		const payload = Buffer.from(JSON.stringify({ accessToken: 'reader', linkId: 'bde1bc3e-1262-4d1b-b2b6-058b04d75fbe', generation: 1, localUserId: 'viewer' }));
		const response = await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
		expect(response.statusCode).toBe(403);
		expect(response.json()).toEqual({ error: 'NOTIFICATIONS_NOT_GRANTED' });
		expect(notifications).toHaveBeenCalledOnce();
	});

	test('origin placement reads advertise a separate capability and authenticate bounded batches when posting is disabled', async () => {
		const read = vi.fn(async () => ({ roots: [] }));
		const candidates = vi.fn(async (_input: unknown) => ({ channels: [] }));
		const app = Fastify();
		servers.push(app);
		await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
		await app.register(async child => {
			const handlers = new Array(27).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
			handlers[26] = { enabled: false, routes: [
				{ name: 'origin-lookup', schema: placementSchemas['origin-lookup'], handle: read },
				{ name: 'timeline', schema: { type: 'object' }, handle: async () => ({ references: [] }) },
				{ name: 'channels', schema: placementSchemas.channels, handle: candidates },
			] };
			registerGridspacePeer(child, r, async () => true, ...handlers);
		}, { prefix: '/gridspace/v1' });
		const handshake = (await app.inject(request())).json();
		expect(handshake.features).toContain(originPlacementCapability);
		expect(handshake.features).toContain(channelRepliesCapability);
		expect(handshake.features).toContain(linkedChannelPreferencesCapability);
		expect(handshake.placementEnabled).toBe(false);
		const candidateInput = { actorId: 'viewer', list: 'favorite', linkedAccount: {
			accessToken: 'test-token', localUserId: 'viewer', generation: 1,
			linkId: 'bde1bc3e-1262-4d1b-b2b6-058b04d75fbe', pairId: 'ee217d06-0ef6-4b14-9ce6-6a162a992ccd',
		} };
		const candidateUrl = '/gridspace/v1/placements/channels';
		const candidatePayload = Buffer.from(JSON.stringify(candidateInput));
		expect((await app.inject({ method: 'POST', url: candidateUrl, payload: candidatePayload, headers: createGridspaceHeaders(g, 'POST', candidateUrl, candidatePayload) })).statusCode).toBe(200);
		expect(candidates).toHaveBeenCalledWith({ ...candidateInput, limit: 12, queryType: 'nameAndDescription' });
		const incompletePayload = Buffer.from(JSON.stringify({ ...candidateInput, linkedAccount: { localUserId: 'viewer' } }));
		expect((await app.inject({ method: 'POST', url: candidateUrl, payload: incompletePayload, headers: createGridspaceHeaders(g, 'POST', candidateUrl, incompletePayload) })).statusCode).toBe(400);
		expect(candidates).toHaveBeenCalledTimes(1);
		const url = '/gridspace/v1/placements/origin-lookup';
		const send = (ids: string[], signed = true) => {
			const payload = Buffer.from(JSON.stringify({ noteIds: ids }));
			return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } });
		};
		expect((await send(['archived1'], false)).statusCode).toBe(403);
		expect((await send(['archived1', 'archived2'])).json()).toEqual({ roots: [] });
		expect((await send(['archived1', 'archived1'])).statusCode).toBe(400);
		expect((await send(Array.from({ length: 101 }, (_, i) => 'id' + i))).statusCode).toBe(400);
		expect(read).toHaveBeenCalledTimes(1);
	});
	test('policy invalidations require the paired signature and contain no user data', async () => {
		const notify = vi.fn(() => ({ ok: true }));
		const app = Fastify(); servers.push(app);
		await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
		await app.register(async child => {
			const handlers = new Array(24).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
			handlers[23] = notify;
			registerGridspacePeer(child, r, async () => true, ...handlers);
		}, { prefix: '/gridspace/v1' });
		const url = '/gridspace/v1/timeline/invalidate';
		const payload = Buffer.from('{}');
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect((await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) })).json()).toEqual({ ok: true });
		expect(notify).toHaveBeenCalledWith();
	});
	test('native timeline hints require the paired signature and contain only an origin note ID', async () => {
		const notify = vi.fn(async () => ({ ok: true }));
		const app = Fastify(); servers.push(app);
		await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
		await app.register(async child => {
			const handlers = new Array(23).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
			handlers[22] = notify;
			registerGridspacePeer(child, r, async () => true, ...handlers);
		}, { prefix: '/gridspace/v1' });
		const url = '/gridspace/v1/timeline/notify';
		const send = (input: object, signed = true) => { const payload = Buffer.from(JSON.stringify(input)); return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } }); };
		expect((await send({ noteId: 'note1', shared: false }, false)).statusCode).toBe(403);
		expect((await send({ noteId: 'note1', shared: false })).json()).toEqual({ ok: true });
		expect(notify).toHaveBeenLastCalledWith({ noteId: 'note1', shared: false });
		expect((await send({ noteId: '../invalid', shared: false })).statusCode).toBe(400);
		expect((await send({ noteId: 'note1', shared: false, text: 'private body' })).statusCode).toBe(200);
		expect(notify).toHaveBeenLastCalledWith({ noteId: 'note1', shared: false });
	});
	test('a public list viewer assertion is accepted only on the HMAC-authenticated timeline route', async () => {
		const action = vi.fn(async () => ({ references: [] }));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, action);
		const url = '/gridspace/v1/private/timeline';
		const input = { mode: 'profile', timelineViewerId: 'viewer', targetUris: ['https://r.example/users/author'] };
		const payload = Buffer.from(JSON.stringify(input));
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect((await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) })).statusCode).toBe(200);
		const invalidUrl = '/gridspace/v1/private/notes';
		expect((await app.inject({ method: 'POST', url: invalidUrl, payload, headers: createGridspaceHeaders(g, 'POST', invalidUrl, payload) })).statusCode).toBe(400);
	});
	test('signed timeline keysets preserve the source ID through consecutive pages', async () => {
		const action = vi.fn(async (_name: string, input: { timelineBefore?: { noteId?: string } }) => ({ ids: input.timelineBefore?.noteId === 'n2' ? ['n1'] : ['n3', 'n2'] }));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, action);
		const url = '/gridspace/v1/private/timeline';
		const send = (input: object, signed = true) => { const payload = Buffer.from(JSON.stringify(input)); return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } }); };
		const input = { channelActorId: 'viewer', mode: 'home' };
		expect((await send(input, false)).statusCode).toBe(403);
		expect((await send(input)).json()).toEqual({ ids: ['n3', 'n2'] });
		const boundary = { sortAt: '1700000000000000', canonicalUri: 'https://r.example/notes/n2', noteId: 'n2' };
		expect((await send({ ...input, timelineBefore: boundary, timelineUpper: { ...boundary, noteId: 'n3' } })).json()).toEqual({ ids: ['n1'] });
		expect(action).toHaveBeenLastCalledWith('timeline', expect.objectContaining({ timelineBefore: boundary }));
		expect((await send({ ...input, timelineBefore: { ...boundary, noteId: '../bad' } })).statusCode).toBe(400);
		expect((await send({ ...input, mode: 'validate', contextMode: 'home', timelineValidate: true, ids: [], timelineSequence: '0' })).statusCode).toBe(200);
		expect(action).toHaveBeenLastCalledWith('timeline', expect.objectContaining({ ids: [], timelineValidate: true }));
	});
	test('public note reads require the paired-server signature and pass only valid note references', async () => {
		const read = vi.fn(async () => ({ id: 'note' }));
		const app = Fastify(); servers.push(app);
		await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
		await app.register(async child => {
			const handlers = new Array(20).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
			handlers[20] = read;
			registerGridspacePeer(child, r, async () => true, ...handlers);
		}, { prefix: '/gridspace/v1' });
		const url = '/gridspace/v1/notes/public';
		const send = (input: object, signed = true) => { const payload = Buffer.from(JSON.stringify(input)); return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } }); };
		expect((await send({ noteId: 'note', channelId: 'channel' }, false)).statusCode).toBe(403);
		expect((await send({ noteId: 'note', channelId: 'channel' })).statusCode).toBe(200);
		// Fastify strips extra fields before dispatching the signed request.
		expect((await send({ noteId: 'note', accessToken: 'private', url: 'https://other.example' })).statusCode).toBe(200);
		expect(read).toHaveBeenLastCalledWith({ noteId: 'note' });
		expect((await send({ noteId: '../note' })).statusCode).toBe(400);
		expect(read).toHaveBeenCalledTimes(2);
	});
	test('channel notification inbox requires a signature and rejects mixed credentials', async () => {
		const notifications = vi.fn(async () => ({}));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, notifications);
		const url = '/gridspace/v1/notifications/query';
		const send = (input: object, signed = true) => { const payload = Buffer.from(JSON.stringify(input)); return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } }); };
		expect((await send({ channelActorId: 'viewer' }, false)).statusCode).toBe(403);
		expect((await send({ channelActorId: 'viewer' })).statusCode).toBe(200);
		expect(notifications).toHaveBeenCalledWith('query', expect.objectContaining({ channelActorId: 'viewer' }));
		expect((await send({ placementActorId: 'viewer' }, false)).statusCode).toBe(403);
		expect((await send({ placementActorId: 'viewer' })).statusCode).toBe(200);
		for (const input of [{ placementActorId: 'viewer', channelActorId: 'other' }, { placementActorId: 'viewer', localUserId: 'other' }, { channelActorId: 'viewer', accessToken: 'mixed' }, { channelActorId: 'viewer', localUserId: 'other' }, { channelActorId: 'bad/id' }, {}]) expect((await send(input)).statusCode).toBe(400);
	});

	test('requires a signed recipient-only notification change hint', async () => {
		const notifications = vi.fn(async () => ({ ok: true }));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, notifications);
		const url = '/gridspace/v1/notifications/changed';
		const payload = Buffer.from(JSON.stringify({ expectedRecipientId: 'viewer' }));
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect((await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) })).statusCode).toBe(200);
		expect(notifications).toHaveBeenCalledExactlyOnceWith('changed', { expectedRecipientId: 'viewer' });
	});

	test('signed context navigation preserves its source anchor, scope and direction', async () => {
		const action = vi.fn(async () => ({}));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, action);
		const url = '/gridspace/v1/private/notes';
		const input = { channelActorId: 'guest', mode: 'context', channelId: 'channel', noteId: 'anchor', contextScope: 'user', order: 'oldest' };
		const send = (value: object) => { const payload = Buffer.from(JSON.stringify(value)); return app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) }); };
		expect((await send(input)).statusCode).toBe(200);
		expect(action).toHaveBeenCalledWith('notes', expect.objectContaining(input));
		expect((await send({ ...input, contextScope: 'anyone' })).statusCode).toBe(400);
	});

	test('requires a signed peer and exactly one bounded actor credential', async () => {
		const update = vi.fn(async () => ({ isFollowing: true, isFavorited: false }));
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, update);
		const url = '/gridspace/v1/private/channel-update';
		const input = { channelId: 'channel', action: 'follow', channelActorId: 'viewer' };
		const request = (body: object) => { const payload = Buffer.from(JSON.stringify(body)); return { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) }; };
		expect((await app.inject({ ...request(input), headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect(update).not.toHaveBeenCalled();
		expect((await app.inject(request(input))).statusCode).toBe(200);
		expect(update).toHaveBeenCalledWith(input);
		for (const invalid of [{ ...input, action: 'delete' }, { ...input, channelId: 'bad/id' }, { ...input, accessToken: 'other' }, { channelId: 'channel', action: 'follow' }]) {
			expect((await app.inject(request(invalid))).statusCode).toBe(400);
		}
		expect(update).toHaveBeenCalledOnce();
	});
});

describe('GridSpace reaction transport', () => {
	test('accepts reaction notifications only from the signed peer with bounded IDs and metadata', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async body => { received.push(body); return { ok: true }; });
		const url = '/gridspace/v1/reactions/notify';
		const input = { reactionId: 'reaction1', actorId: 'actor', noteId: 'note', reaction: ':wave@g.example:', createdAt: Date.now() };
		const send = (body: object, signed = true) => {
			const payload = Buffer.from(JSON.stringify(body));
			return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } });
		};
		expect((await send(input, false)).statusCode).toBe(403);
		expect((await send(input)).statusCode).toBe(200);
		expect(received).toEqual([input]);
		for (const body of [{ ...input, actorId: 'https://evil.example/a' }, { ...input, reaction: 'a'.repeat(261) }, { ...input, createdAt: -1 }]) {
			expect((await send(body)).statusCode).toBe(400);
		}
		expect((await send({ ...input, text: 'stripped by the schema' })).statusCode).toBe(200);
		expect(received.at(-1)).toEqual(input);
	});

	test('authenticates update notifications and bounds them without accepting reaction content', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async input => { received.push(input); return { ok: true }; });
		const url = '/gridspace/v1/reactions/updated';
		const input = { uris: [`${r.origin}/notes/abc`] }; const payload = Buffer.from(JSON.stringify(input));
		const req = { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) };
		expect((await app.inject({ ...req, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect((await app.inject({ ...req, headers: createGridspaceHeaders({ ...g, origin: 'https://outsider.example' }, 'POST', url, payload) })).statusCode).toBe(403);
		expect((await app.inject(req)).statusCode).toBe(200);
		expect((await app.inject(req)).statusCode).toBe(409);
		for (const uris of [[], Array.from({ length: 101 }, (_, i) => `${r.origin}/notes/n${i}`)]) {
			const body = Buffer.from(JSON.stringify({ uris }));
			expect((await app.inject({ ...req, payload: body, headers: createGridspaceHeaders(g, 'POST', url, body) })).statusCode).toBe(400);
		}
		expect(received).toEqual([input]);
		expect((await app.inject(request())).json().features).toContain('community-reaction-updates');
		expect((await (await server(false)).inject(req)).statusCode).toBe(404);
	});
	test('requires the exact signed peer, rejects replay and bounds lists', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, async body => { received.push(body); return []; });
		const url = '/gridspace/v1/reactions';
		const input = { mode: 'show', uris: [`${r.origin}/notes/abc`], viewerId: 'viewer' };
		const payload = Buffer.from(JSON.stringify(input));
		const request = { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) };
		expect((await app.inject({ ...request, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		const outsider = { ...g, origin: 'https://outsider.example' };
		expect((await app.inject({ ...request, headers: createGridspaceHeaders(outsider, 'POST', url, payload) })).statusCode).toBe(403);
		expect((await app.inject(request)).statusCode).toBe(200);
		expect((await app.inject(request)).statusCode).toBe(409);
		for (const extra of [{ limit: 101 }, { viewerId: '../escape' }, { uris: [] }, { mode: 'list', uris: [input.uris[0], `${r.origin}/notes/def`] }, { before: { time: 1, id: 'abc', origin: outsider.origin } }]) {
			const body = Buffer.from(JSON.stringify({ ...input, ...extra }));
			expect((await app.inject({ ...request, payload: body, headers: createGridspaceHeaders(g, 'POST', url, body) })).statusCode).toBe(400);
		}
		expect(received).toEqual([input]);
	});
	test('returns no-store failures without exposing details and is absent when disabled', async () => {
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, async () => { throw new Error('synthetic secret'); });
		const url = '/gridspace/v1/reactions'; const payload = Buffer.from(JSON.stringify({ mode: 'show', uris: [`${r.origin}/notes/abc`] }));
		const response = await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
		expect(response.statusCode).toBe(503); expect(response.headers['cache-control']).toBe('no-store');
		expect(response.json()).toEqual({ error: 'PEER_REACTIONS_UNAVAILABLE' });
		expect((await (await server(false)).inject({ method: 'POST', url, payload })).statusCode).toBe(404);
	});
});

describe('GridSpace delegated reply transport', () => {
	test('accepts a signed old-account self-renote without a reply or channel target', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, async body => { received.push(body); return { createdNoteId: 'renote' }; });
		const url = '/gridspace/v1/private/reply';
		const input = { accessToken: 'fixture', linkId: '00000000-0000-4000-8000-000000000001', generation: 1, localUserId: 'viewer', renoteId: 'parent', action: 'send', requestId: '00000000-0000-4000-8000-000000000002' };
		for (const [body, expected] of [[input, 200], [{ ...input, renoteId: '../parent' }, 400]] as const) {
			const payload = Buffer.from(JSON.stringify(body));
			expect((await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) })).statusCode).toBe(expected);
		}
		expect(received).toEqual([input]);
	});

	test('preserves signed channel renote targets and rejects malformed or unsigned requests', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, async body => { received.push(body); return { createdNoteId: 'renote' }; });
		const url = '/gridspace/v1/private/reply';
		const input = { channelActorId: 'griduser', channelId: 'channel', renoteId: 'target', action: 'send', requestId: '00000000-0000-4000-8000-000000000003' };
		const send = (value: object, signed = true) => {
			const payload = Buffer.from(JSON.stringify(value));
			return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } });
		};
		expect((await send(input, false)).statusCode).toBe(403);
		expect((await send({ ...input, renoteId: '../target' })).statusCode).toBe(400);
		expect((await send(input)).statusCode).toBe(200);
		expect(received).toEqual([input]);
	});

	test('requires the signed peer, bounds text and forbids caller-selected audiences or identities', async () => {
		const received: object[] = [];
		const app = await server(true, undefined, undefined, undefined, undefined, undefined, async body => { received.push(body); return { createdNoteId: 'reply' }; });
		const url = '/gridspace/v1/private/reply';
		const input = { accessToken: 'fixture', linkId: '00000000-0000-4000-8000-000000000001', generation: 1, localUserId: 'viewer', noteId: 'parent', action: 'send', requestId: '00000000-0000-4000-8000-000000000002', text: 'reply' };
		const send = (value: object, signed = true) => {
			const payload = Buffer.from(JSON.stringify(value));
			return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } });
		};
		expect((await send(input, false)).statusCode).toBe(403);
		// Empty text is valid transport for attachment-only replies; the service
		// checks the combined text/file content after authorization.
		for (const extra of [{ text: 'a'.repeat(3001) }, { cw: 'a'.repeat(101) }, { requestId: 'not-a-uuid' }]) {
			expect((await send({ ...input, ...extra })).statusCode, JSON.stringify(extra)).toBe(400);
		}
		// Fastify strips unknown properties; none can reach the posting service.
		for (const extra of [{ visibility: 'public' }, { visibleUserIds: ['outsider'] }, { userId: 'other' }, { localOnly: false }]) {
			expect((await send({ ...input, ...extra })).statusCode).toBe(200);
			expect(received.at(-1)).toEqual(input);
		}
		const response = await send(input);
		expect(response.statusCode).toBe(200);
		expect(response.headers['cache-control']).toBe('no-store');
		expect(received).toHaveLength(5);
		expect((await (await server(false)).inject({ method: 'POST', url, payload: input })).statusCode).toBe(404);
	});
});

describe('GridSpace search transport', () => {
	test('authenticates, bounds queries, rejects delegation and advertises only implemented search', async () => {
		let calls = 0;
		const app = await server(true, undefined, undefined, undefined, undefined, async () => { calls++; return { active: true, items: [] }; });
		const url = '/gridspace/v1/search';
		const input = { kind: 'notes', query: 'past notes', limit: 20 };
		const send = (body: object, signed = true) => {
			const payload = Buffer.from(JSON.stringify(body));
			return app.inject({ method: 'POST', url, payload, headers: signed ? createGridspaceHeaders(g, 'POST', url, payload) : { 'content-type': 'application/json' } });
		};
		expect((await app.inject(request())).json().features).toEqual(['community-search']);
		expect((await send(input, false)).statusCode).toBe(403);
		expect((await send(input)).statusCode).toBe(200);
		for (const extra of [{ query: 'a'.repeat(201) }, { query: '' }, { limit: 21 }, { ids: Array.from({ length: 21 }, (_, n) => String(n)) }, { viewerId: '../secret' }, { link: { id: '87d7b3cb-7e34-427e-b1b2-af4c93b2e07a', generation: 1, counterpartId: 'me' } }]) {
			expect((await send({ ...input, ...extra })).statusCode).toBe(400);
		}
		expect(calls).toBe(1);
	});

	test('hides failures and never mounts on an ordinary instance', async () => {
		const app = await server(true, undefined, undefined, undefined, undefined, async () => { throw new Error('synthetic secret'); });
		const url = '/gridspace/v1/search';
		const payload = Buffer.from(JSON.stringify({ kind: 'users', query: 'someone', limit: 10 }));
		const response = await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
		expect(response.statusCode).toBe(503);
		expect(response.json()).toEqual({ error: 'PEER_SEARCH_UNAVAILABLE' });
		expect(response.headers['cache-control']).toBe('no-store');
		expect((await (await server(false)).inject({ method: 'POST', url, payload: {} })).statusCode).toBe(404);
	});
});

describe('GridSpace account link transport', () => {
	test('publishes only the exact client and redirect origins', async () => {
		const app = await server(true, undefined, async () => ({}));
		const metadata = await app.inject({ method: 'GET', url: '/gridspace/v1/oauth-client' });
		expect(metadata.json()).toMatchObject({ client_id: r.origin + '/gridspace/v1/oauth-client', redirect_uris: [r.origin + '/settings/gridspace'] });
		expect((await app.inject(request())).json().features).toEqual(['account-link-follow-copy']);
	});

	test('requires a signature and rejects replay before processing a token', async () => {
		let calls = 0;
		const app = await server(true, undefined, async () => { calls++; return { id: 'person' }; });
		const url = '/gridspace/v1/link/identity';
		const payload = Buffer.from(JSON.stringify({ accessToken: 'synthetic-token' }));
		const unsigned = { method: 'POST' as const, url, payload, headers: { 'content-type': 'application/json' } };
		expect((await app.inject(unsigned)).statusCode).toBe(403);
		expect(calls).toBe(0);
		const signed = { ...unsigned, headers: createGridspaceHeaders(g, 'POST', url, payload) };
		expect((await app.inject(signed)).statusCode).toBe(200);
		expect((await app.inject(signed)).statusCode).toBe(409);
		expect(calls).toBe(1);
	});

	test('does not expose unexpected exception details', async () => {
		const app = await server(true, undefined, async () => { throw new Error('synthetic-secret'); });
		const url = '/gridspace/v1/link/identity';
		const payload = Buffer.from(JSON.stringify({ accessToken: 'synthetic-token' }));
		const response = await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
		expect(response.json()).toEqual({ error: 'PEER_UNAVAILABLE' });
		expect(response.headers['cache-control']).toBe('no-store');
	});
	test('profile readiness requires a peer signature and the complete link binding without an OAuth token', async () => {
		const action = vi.fn(async () => ({ ready: true }));
		const app = await server(true, undefined, action);
		const url = '/gridspace/v1/link/profile-ready';
		const input = { linkId: '10e3aca9-d07c-409d-8dcc-721380d495ad', generation: 1, localUserId: 'source' };
		const payload = Buffer.from(JSON.stringify(input));
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		expect(action).not.toHaveBeenCalled();
		const response = await app.inject({ method: 'POST', url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) });
		expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ ready: true });
		expect(action).toHaveBeenCalledWith('profile-ready', input);
	});

	test('does not register link or client routes when disabled', async () => {
		const app = await server(false, undefined, async () => ({}));
		expect((await app.inject({ method: 'GET', url: '/gridspace/v1/oauth-client' })).statusCode).toBe(404);
		expect((await app.inject({ method: 'POST', url: '/gridspace/v1/link/identity', payload: {} })).statusCode).toBe(404);
	});
});

describe('GridSpace peer handshake', () => {
	test('is absent by default', async () => {
		const response = await (await server(false)).inject(request());
		expect(response.statusCode).toBe(404);
	});

	test('authenticates a peer without advertising unfinished user features', async () => {
		const response = await (await server()).inject(request());
		expect(response.statusCode).toBe(200);
		expect(response.headers['cache-control']).toBe('no-store');
		expect(response.json()).toEqual({ protocolVersion: 1, communityId: 'lab', origin: r.origin, peerOrigin: g.origin, features: [] });
	});

	test('refuses unsigned requests', async () => {
		const req = request();
		const response = await (await server()).inject({ ...req, headers: { 'content-type': 'application/json' } });
		expect(response.statusCode).toBe(403);
	});

	test('accepts a nonce only once across concurrent requests', async () => {
		const app = await server();
		const req = request();
		const responses = await Promise.all(Array.from({ length: 8 }, () => app.inject(req)));
		expect(responses.filter(response => response.statusCode === 200)).toHaveLength(1);
		expect(responses.filter(response => response.statusCode === 409)).toHaveLength(7);
	});

	test('fails closed when the shared replay store is unavailable', async () => {
		const app = await server(true, async () => { throw new Error('unavailable'); });
		expect((await app.inject(request())).statusCode).toBe(503);
	});

	test('rejects incompatible protocol versions', async () => {
		const response = await (await server()).inject(request(2));
		expect(response.statusCode).toBe(409);
		expect(response.json().error).toBe('PEER_PROTOCOL_INCOMPATIBLE');
	});

	test('rejects changed wire bytes', async () => {
		const req = request();
		const response = await (await server()).inject({ ...req, payload: '{ "protocolVersion":1}' });
		expect(response.statusCode).toBe(403);
	});

	test('rejects malformed, oversized and unsupported bodies', async () => {
		const app = await server();
		const req = request();
		expect((await app.inject({ ...req, payload: '{' })).statusCode).toBe(400);
		expect((await app.inject({ ...req, payload: 'x'.repeat(4097) })).statusCode).toBe(413);
		expect((await app.inject({ ...req, headers: { ...req.headers, 'content-type': 'text/plain' } })).statusCode).toBe(415);
	});
});

describe('GridSpace note transport', () => {
	test.each(['read', 'sync'])('authenticates and replay-protects %s', async name => {
		let calls = 0;
		const app = await server(true, undefined, undefined, async () => { calls++; return { ok: true }; });
		const url = `/gridspace/v1/notes/${name}`;
		const payload = Buffer.from(JSON.stringify({ noteId: 'test' }));
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		const input = { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) };
		expect((await app.inject(input)).statusCode).toBe(200);
		expect((await app.inject(input)).statusCode).toBe(409);
		expect(calls).toBe(1);
	});
});

describe('GridSpace history transport', () => {
	test('authenticates, limits and replay-protects history requests', async () => {
		let calls = 0;
		const app = await server(true, undefined, undefined, undefined, async () => { calls++; return { active: true, items: [] }; });
		const url = '/gridspace/v1/history';
		const body = { userId: 'a', counterpartId: 'b', linkId: '46059293-4b67-4834-9786-d86f092887e7', generation: 1, limit: 10, withReplies: true, withRenotes: true, withFiles: false };
		const payload = Buffer.from(JSON.stringify(body));
		expect((await app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
		const input = { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) };
		expect((await app.inject(input)).statusCode).toBe(200);
		expect((await app.inject(input)).statusCode).toBe(409);
		const oversized = Buffer.from(JSON.stringify({ ...body, limit: 21 }));
		expect((await app.inject({ method: 'POST', url, payload: oversized, headers: createGridspaceHeaders(g, 'POST', url, oversized) })).statusCode).toBe(400);
		expect(calls).toBe(1);
		expect((await app.inject(request())).json().features).toContain('member-history');
	});
});

test('batch read requires an authenticated non-replayed request and bounded unique IDs', async () => {
	const received: string[][] = [];
	const app = await server(true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async ids => { received.push(ids); return { items: [] }; });
	const url = '/gridspace/v1/notes/read-many';
	const payload = Buffer.from(JSON.stringify({ noteIds: ['a', 'b'] }));
	const req = { method: 'POST' as const, url, payload, headers: createGridspaceHeaders(g, 'POST', url, payload) };
	expect((await app.inject({ ...req, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
	expect((await app.inject(req)).statusCode).toBe(200);
	expect((await app.inject(req)).statusCode).toBe(409);
	for (const noteIds of [[], ['a', 'a'], ['../a'], Array.from({ length: 21 }, (_, i) => String(i))]) {
		const body = Buffer.from(JSON.stringify({ noteIds }));
		expect((await app.inject({ ...req, payload: body, headers: createGridspaceHeaders(g, 'POST', url, body) })).statusCode).toBe(400);
	}
	expect(received).toEqual([['a', 'b']]);
	expect((await app.inject(request())).json().features).toContain('community-note-batch');
});
