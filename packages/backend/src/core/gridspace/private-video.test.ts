/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import fastifyRawBody from 'fastify-raw-body';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { registerGridspacePeer } from '@/server/gridspace/peer-server.js';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import { GridspaceLinkError } from './GridspaceLinkService.js';
import { createGridspaceHeaders, type GridspacePeerConfig } from './peer-protocol.js';
import type { PrivatePeerRequest } from './private-protocol.js';

const origin = 'https://source.example';
const peerOrigin = 'https://viewer.example';
const peer = { origin, peerOrigin, keyId: 'key', communityId: 'test', secret: Buffer.alloc(32, 1) } as GridspacePeerConfig;
const url = '/gridspace/v1/private/video';
const request = { noteId: 'note', fileId: 'file', channelId: 'channel', offset: 2, length: 8, channelActorId: 'guest' };
const input = { ...request, mode: 'show' } as const;
const linked = { localUserId: 'reader', accessToken: 'test', linkId: 'a8fdb901-97df-4459-81a5-d9f80dc9efcf', generation: 1 };
let dir: string;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'peer-video-'));
	await writeFile(join(dir, 'movie'), 'abcdef');
});
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

function fixture() {
	const file = { id: 'file', type: 'video/mp4', size: 6, storedInternal: true, accessKey: 'movie' };
	const note = { id: 'note', fileIds: ['file'], channelId: null, multiNoteKind: 'root', includeDefault: false };
	const grant = { localUserId: 'local', initiator: false };
	const placements = new Map([['note', [{ origin, channelId: 'channel', state: 'active' }]]]);
	const pack = vi.fn().mockResolvedValue(placements);
	const findOneBy = vi.fn().mockResolvedValue(file);
	const sourceNotes = vi.fn().mockResolvedValue([note]);
	const authorizeRead = vi.fn().mockResolvedValue(grant);
	const limit = vi.fn().mockResolvedValue(undefined);
	const service: GridspacePrivateService = Object.assign(Object.create(GridspacePrivateService.prototype), {
		peer, db: { getRepository: () => ({ findOneBy }) }, sourceNotes, authorizeRead, notePlacements: { pack },
		storage: { resolvePath: (key: string) => join(dir, key) },
	});
	return { service, pack, findOneBy, file, note, grant, placements, authorizeRead, limit, sourceNotes };
}

test('signed route accepts exactly one credential type, reauthorizes the note, and only returns the requested video bytes', async () => {
	const f = fixture();
	const app = Fastify();
	await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
	const handler = vi.fn(async (name: string, body: PrivatePeerRequest) => {
		expect(name).toBe('video');
		return f.service.peerVideo(body, f.limit);
	});
	await app.register(async child => registerGridspacePeer(child, peer, async () => true, undefined, undefined, undefined, undefined, handler), { prefix: '/gridspace/v1' });
	const send = (data: object, signed = true) => {
		const payload = Buffer.from(JSON.stringify(data));
		const headers = signed ? createGridspaceHeaders({ ...peer, origin: peerOrigin, peerOrigin: origin }, 'POST', url, payload) : { 'content-type': 'application/json' };
		return app.inject({ method: 'POST', url, payload, headers });
	};
	try {
		expect((await send(request, false)).statusCode).toBe(403);
		for (const change of [{ accessToken: 'other' }, linked, { length: 2097153 }, { length: 0 }, { offset: '0' }, { offset: 0.1 },
			{ url: 'https://other.example/' }, { mode: 'home' }, { channelId: undefined }, { fileId: undefined }]) {
			expect((await send({ ...request, ...change })).statusCode).toBe(400);
		}
		expect(handler).not.toHaveBeenCalled();
		for (const payload of [request, { ...request, channelActorId: undefined, ...linked }]) {
			const res = await send(payload);
			expect(res.statusCode).toBe(200);
			expect(res.headers['cache-control']).toBe('private, no-store');
			expect(res.json()).toEqual({ data: 'Y2RlZg==', type: 'video/mp4', offset: 2, total: 6 });
		}
		expect(f.limit).toHaveBeenCalledWith('local');
		expect(f.authorizeRead).toHaveBeenCalledTimes(6);
		expect(f.sourceNotes).toHaveBeenCalledTimes(4);
		f.limit.mockRejectedValueOnce(new GridspaceLinkError('RATE_LIMITED'));
		expect((await send(request)).statusCode).toBe(429);
	} finally { await app.close(); }
});

test.each(['file', 'note', 'visibility', 'placement', 'channel', 'identity', 'grant', 'last-check', 'video'])('refuses invalid or revoked %s', async problem => {
	const f = fixture();
	if (problem === 'file') f.findOneBy.mockResolvedValueOnce(f.file).mockResolvedValueOnce({ ...f.file, accessKey: 'changed' });
	if (problem === 'note') f.sourceNotes.mockResolvedValue([{ ...f.note, fileIds: ['another'] }]);
	if (problem === 'visibility') f.sourceNotes.mockResolvedValueOnce([f.note]).mockResolvedValueOnce([]);
	if (problem === 'placement') f.pack.mockResolvedValueOnce(f.placements).mockResolvedValueOnce(new Map());
	if (problem === 'channel') f.pack.mockResolvedValue(new Map([['note', [{ origin, channelId: 'wrong', state: 'active' }]]]));
	if (problem === 'identity') f.authorizeRead.mockResolvedValueOnce(f.grant).mockResolvedValueOnce({ localUserId: 'other' });
	if (problem === 'grant') f.authorizeRead.mockResolvedValueOnce(f.grant).mockRejectedValueOnce(new Error('revoked'));
	if (problem === 'last-check') f.authorizeRead.mockResolvedValueOnce(f.grant).mockResolvedValueOnce(f.grant).mockRejectedValueOnce(new Error('revoked'));
	if (problem === 'video') f.findOneBy.mockResolvedValue({ ...f.file, type: 'image/png' });
	await expect(f.service.peerVideo(input, f.limit)).rejects.toThrow();
});

test('omitting channelId cannot bypass a removed placement, and reciprocal readers cannot access videos', async () => {
	const f = fixture();
	const unscoped = { ...input, ...linked, channelActorId: undefined, channelId: undefined };
	await expect(f.service.peerVideo(unscoped, f.limit)).rejects.toThrow();
	f.sourceNotes.mockResolvedValue([{ id: 'note', fileIds: ['file'] }]);
	expect((await f.service.peerVideo(unscoped, f.limit)).offset).toBe(2);
	f.authorizeRead.mockResolvedValue({ ...f.grant, initiator: true });
	await expect(f.service.peerVideo(unscoped, f.limit)).rejects.toThrow('AUTHORIZATION_REVOKED');
});
