/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Fastify from 'fastify';
import fastifyRawBody from 'fastify-raw-body';
import { afterEach, expect, test, vi } from 'vitest';
import { createGridspaceHeaders, resolveGridspaceConfig } from '@/core/gridspace/peer-protocol.js';
import { moderationEmailPath } from '@/core/gridspace/moderation-email-protocol.js';
import { registerGridspacePeer } from './peer-server.js';
import type { FastifyInstance } from 'fastify';

const env = { GRIDSPACE_EMAIL_TEST_KEY: Buffer.alloc(32, 1).toString('base64') };
const config = { enabled: true, communityId: 'test', keyId: 'test', secretEnv: 'GRIDSPACE_EMAIL_TEST_KEY' };
const g = resolveGridspaceConfig({ ...config, peerUrl: 'https://r.example' }, 'https://g.example', env)!;
const r = resolveGridspaceConfig({ ...config, peerUrl: g.origin }, g.peerOrigin, env)!;
const servers: FastifyInstance[] = [];

afterEach(async () => {
	await Promise.all(servers.splice(0).map(app => app.close()));
});

test.each([[g, r], [r, g]])('moderation email requires a fresh paired signature in both directions (%j)', async (sender, receiver) => {
	const email = { email: 'alice@example.test', emailVerified: true };
	const read = vi.fn(async () => email);
	const app = Fastify(); servers.push(app);
	const used = new Set<string>();
	await app.register(fastifyRawBody, { global: false, encoding: null, runFirst: true });
	await app.register(async child => {
		const handlers = new Array(29).fill(undefined) as Parameters<typeof registerGridspacePeer> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;
		handlers[28] = read;
		registerGridspacePeer(child, receiver, async key => {
			if (used.has(key)) return false;
			used.add(key); return true;
		}, ...handlers);
	}, { prefix: '/gridspace/v1' });
	const input = { username: 'alice', requesterIsAdministrator: false };
	const payload = Buffer.from(JSON.stringify(input));
	const signed = { method: 'POST' as const, url: moderationEmailPath, payload, headers: createGridspaceHeaders(sender, 'POST', moderationEmailPath, payload) };
	expect((await app.inject({ ...signed, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
	expect((await app.inject({ ...signed, headers: { ...signed.headers, 'x-gridspace-origin': 'https://other.example' } })).statusCode).toBe(403);
	expect(read).not.toHaveBeenCalled();
	const response = await app.inject(signed);
	expect(response.statusCode).toBe(200);
	expect(response.json()).toEqual(email);
	expect(response.headers['cache-control']).toBe('no-store');
	expect(read).toHaveBeenCalledWith(input);
	expect((await app.inject(signed)).statusCode).toBe(409);
	expect(read).toHaveBeenCalledTimes(1);
	for (const body of [{ username: 'alice' }, { ...input, username: '../alice' }, { ...input, username: 'x'.repeat(129) }]) {
		const invalid = Buffer.from(JSON.stringify(body));
		expect((await app.inject({ ...signed, payload: invalid, headers: createGridspaceHeaders(sender, 'POST', moderationEmailPath, invalid) })).statusCode).toBe(400);
	}
	expect(read).toHaveBeenCalledTimes(1);
	read.mockRejectedValue(new Error('private diagnostic'));
	const failed = await app.inject({ ...signed, headers: createGridspaceHeaders(sender, 'POST', moderationEmailPath, payload) });
	expect(failed.statusCode).toBe(503);
	expect(failed.json()).toEqual({ error: 'PEER_UNAVAILABLE' });
});

test('disabled peers do not register the moderation email route', async () => {
	const app = Fastify(); servers.push(app);
	await app.register(async child => registerGridspacePeer(child, null, async () => true), { prefix: '/gridspace/v1' });
	expect((await app.inject({ method: 'POST', url: moderationEmailPath, payload: { username: 'alice', requesterIsAdministrator: true } })).statusCode).toBe(404);
});
