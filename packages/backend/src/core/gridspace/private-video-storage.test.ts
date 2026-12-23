/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mkdtemp, open, rm } from 'node:fs/promises';
import type { Agent } from 'node:https';
import type { LookupFunction } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import fetch, { Response } from 'node-fetch';
import type { InternalStorageService } from '@/core/InternalStorageService.js';
import { readVideoChunk, VIDEO_CHUNK_BYTES } from './private-video.js';

const dnsLookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns', async importOriginal => ({ ...await importOriginal<typeof import('node:dns')>(), lookup: dnsLookup }));
vi.mock('node-fetch', async importOriginal => ({ ...await importOriginal<typeof import('node-fetch')>(), default: vi.fn() }));

const file = { id: 'video', type: 'video/mp4', size: 20 * 1024 * 1024, md5: 'test', isLink: false,
	storedInternal: true, accessKey: 'movie.mp4', url: 'https://media.example/movie' };
const external = { ...file, storedInternal: false, isLink: true, size: 0 };
const storage = {} as InternalStorageService;
const range = { offset: 1, length: 4 };

test('reads exact byte ranges from a large sparse internal file, including a short tail', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'private-video-'));
	try {
		const path = join(dir, file.accessKey);
		const handle = await open(path, 'w');
		try {
			await handle.write(Buffer.from('play'), 0, 4, file.size - 4);
		} finally { await handle.close(); }
		const local = { resolvePath: (key: string) => join(dir, key) } as InternalStorageService;
		const chunk = await readVideoChunk(local, file, { offset: file.size - 3, length: VIDEO_CHUNK_BYTES });
		expect(chunk).toEqual({ type: file.type, offset: file.size - 3, total: file.size, data: Buffer.from('lay').toString('base64') });
		const full = await readVideoChunk(local, file, { offset: 0, length: VIDEO_CHUNK_BYTES });
		expect(Buffer.from(full.data, 'base64')).toHaveLength(VIDEO_CHUNK_BYTES);
		await expect(readVideoChunk(local, { ...file, size: file.size - 1 }, range)).rejects.toThrow();
		await expect(readVideoChunk(local, { ...file, accessKey: '../movie.mp4' }, range)).rejects.toThrow();
	} finally { await rm(dir, { recursive: true, force: true }); }
});

test.each([{ offset: -1, length: 1 }, { offset: 0.1, length: 1 }, { offset: file.size, length: 1 },
	{ offset: 0, length: 0 }, { offset: 0, length: VIDEO_CHUNK_BYTES + 1 }])('rejects invalid range %o', async input => {
	await expect(readVideoChunk(storage, file, input)).rejects.toThrow('Private video unavailable');
});

test('rejects non-video, oversized or untrusted destinations before fetching', async () => {
	vi.mocked(fetch).mockClear();
	for (const change of [{ type: 'audio/mp4' }, { type: 'text/html' }, { size: 5 * 1024 ** 3 + 1 },
		{ url: 'file:///etc/hosts' }, { url: 'https://127.0.0.1/' }, { url: 'http://media.example/' },
		{ url: 'https://[::1]/' }, { url: 'https://name@media.example/' }, { url: 'https://media.example:8443/' }]) {
		await expect(readVideoChunk(storage, { ...external, ...change }, range)).rejects.toThrow('Private video unavailable');
	}
	expect(fetch).not.toHaveBeenCalled();
});

test('the socket lookup rejects private and mixed DNS answers including IPv4-mapped addresses', async () => {
	vi.mocked(fetch).mockRejectedValueOnce(new Error('stop before network'));
	await expect(readVideoChunk(storage, external, range)).rejects.toThrow('stop before network');
	const agent = vi.mocked(fetch).mock.lastCall![1]!.agent as Agent;
	const lookup = agent.options.lookup as LookupFunction;
	for (const address of ['127.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fd00::1']) {
		dnsLookup.mockImplementationOnce((_host, _options, callback) => {
			callback(null, [{ address: '8.8.8.8', family: 4 }, { address, family: address.includes(':') ? 6 : 4 }]);
		});
		const result = vi.fn();
		lookup('media.example', { all: true }, result);
		expect(result.mock.calls[0][0]).toBeInstanceOf(Error);
	}
	dnsLookup.mockImplementationOnce((_host, _options, callback) => callback(null, [{ address: '8.8.8.8', family: 4 }]));
	const result = vi.fn();
	lookup('media.example', {}, result);
	expect(result).toHaveBeenCalledWith(null, '8.8.8.8', 4);
});

const headers = { 'content-type': 'video/mp4', 'content-range': 'bytes 1-3/4', 'content-length': '3' };
test('accepts a verified 206 for a DB link of unknown length and bounds even the transport', async () => {
	vi.mocked(fetch).mockResolvedValueOnce(new Response('abc', { status: 206, headers }));
	expect(await readVideoChunk(storage, external, range)).toEqual({ type: file.type, total: 4, offset: 1, data: 'YWJj' });
	expect(fetch).toHaveBeenLastCalledWith(new URL(file.url), expect.objectContaining({
		headers: { Range: 'bytes=1-4', 'Accept-Encoding': 'identity' }, redirect: 'error', compress: false, size: 4,
	}));
});

test('rejects full responses, mismatched metadata, compressed, short or extra data', async () => {
	for (const [status, overrides, body] of [
		[200, {}, 'abc'], [206, { 'content-range': 'bytes 0-2/4' }, 'abc'],
		[206, { 'content-range': 'bytes 1-3/5' }, 'abc'], [206, { 'content-range': 'bytes 1-4/*' }, 'abcd'],
		[206, { 'content-type': 'text/html' }, 'abc'], [206, { 'content-encoding': 'gzip' }, 'abc'],
		[206, { 'content-length': '5' }, 'abc'], [206, {}, 'ab'], [206, {}, 'abcd'],
	] as const) {
		vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { status, headers: { ...headers, ...overrides } }));
		await expect(readVideoChunk(storage, external, range)).rejects.toThrow();
	}
	vi.mocked(fetch).mockResolvedValueOnce(new Response('abc', { status: 206, headers }));
	await expect(readVideoChunk(storage, { ...file, storedInternal: false }, range)).rejects.toThrow();
});
