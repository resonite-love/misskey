/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lookup } from 'node:dns';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Agent } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import ipaddr from 'ipaddr.js';
import fetch from 'node-fetch';
import type { InternalStorageService } from '@/core/InternalStorageService.js';
import type { MiDriveFile } from '@/models/DriveFile.js';

// Shared wire ceiling, independent of either site's upload policy.
const VIDEO_TOTAL_BYTES = 5 * 1024 * 1024 * 1024;
export const VIDEO_CHUNK_BYTES = 2 * 1024 * 1024;
export const VIDEO_REQUESTS_PER_MINUTE = 120;
const id = { type: 'string', pattern: '^[a-zA-Z0-9]{1,32}$' } as const;
export const videoProperties = {
	noteId: id, fileId: id, channelId: id,
	offset: { type: 'integer', minimum: 0, maximum: VIDEO_TOTAL_BYTES - 1 },
	length: { type: 'integer', minimum: 1, maximum: VIDEO_CHUNK_BYTES },
} as const;
export type VideoRequest = { noteId: string; fileId: string; channelId?: string; offset: number; length: number };
export type VideoChunk = { data: string; type: string; offset: number; total: number };
type VideoFile = Pick<MiDriveFile, 'id' | 'type' | 'size' | 'md5' | 'storedInternal' | 'accessKey' | 'url' | 'isLink'>;
type Range = Pick<VideoRequest, 'offset' | 'length'>;

function check(valid: unknown): asserts valid {
	if (!valid) throw new Error('Private video unavailable');
}

export function videoSize(file: Pick<VideoFile, 'type' | 'size'>, { offset, length }: Range): number {
	check(/^video\/[a-z0-9][a-z0-9.+-]{0,63}$/.test(file.type));
	check(Number.isSafeInteger(offset) && offset >= 0 && offset < VIDEO_TOTAL_BYTES);
	check(Number.isSafeInteger(length) && length >= 1 && length <= VIDEO_CHUNK_BYTES);
	// PostgreSQL bigint may arrive as a decimal string. A remote link can have unknown size.
	const size = Number(file.size);
	check(String(size) === String(file.size) && Number.isSafeInteger(size) && size >= 0 && size <= VIDEO_TOTAL_BYTES);
	check(!size || offset < size);
	return size;
}

export function sameVideo(a: VideoFile, b: VideoFile | null): boolean {
	return b != null && a.id === b.id && a.type === b.type && a.size === b.size && a.md5 === b.md5 &&
		a.storedInternal === b.storedInternal && a.accessKey === b.accessKey && a.url === b.url && a.isLink === b.isLink;
}

// Filter the exact DNS answers used by the connecting socket. Do not resolve
// twice, use an instance's private-network exceptions, or follow redirects.
const publicHttps = new Agent({
	keepAlive: true, maxSockets: 16, maxTotalSockets: 64, maxFreeSockets: 4,
	lookup(host, options, callback) {
		lookup(host, { ...options, all: true }, (err, addresses) => {
			if (err || !addresses.length || addresses.some(item => ipaddr.process(item.address).range() !== 'unicast')) {
				callback(err ?? new Error('Non-public destination'), '', 0);
			} else if (options.all) {
				callback(null, addresses);
			} else {
				callback(null, addresses[0].address, addresses[0].family);
			}
		});
	},
});

async function external(file: VideoFile, offset: number, end: number, size: number) {
	const url = new URL(file.url);
	check(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash);
	// IP literals bypass the agent's lookup callback.
	check(!isIP(url.hostname.replace(/^\[|\]$/g, '')) && url.hostname.includes('.'));
	const response = await fetch(url, {
		agent: publicHttps, headers: { Range: `bytes=${offset}-${end}`, 'Accept-Encoding': 'identity' },
		redirect: 'error', compress: false, signal: AbortSignal.timeout(7000), size: end - offset + 1,
	});
	try {
		const header = (name: string) => response.headers.get(name);
		check(response.status === 206 && (header('content-encoding') ?? 'identity').toLowerCase() === 'identity');
		check(header('content-type')?.split(';')[0].trim().toLowerCase() === file.type);
		const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header('content-range') ?? '');
		check(range && Number(range[1]) === offset);
		const total = Number(range[3]);
		check(Number.isSafeInteger(total) && total > offset && total <= VIDEO_TOTAL_BYTES && (!size || total === size));
		const last = Math.min(end, total - 1);
		check(Number(range[2]) === last);
		const expected = last - offset + 1;
		check(!response.headers.has('content-length') || header('content-length') === String(expected));
		const data = Buffer.from(await response.arrayBuffer());
		check(data.length === expected);
		return { data, total };
	} finally {
		if (response.body instanceof Readable) response.body.destroy();
	}
}

async function internal(storage: InternalStorageService, key: string, offset: number, end: number, total: number) {
	check(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(key));
	const handle = await open(storage.resolvePath(key), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
	try {
		const stat = await handle.stat();
		check(stat.isFile() && stat.size === total);
		const data = Buffer.alloc(end - offset + 1);
		for (let pos = 0; pos < data.length;) {
			const { bytesRead } = await handle.read(data, pos, data.length - pos, offset + pos);
			check(bytesRead > 0);
			pos += bytesRead;
		}
		return { data, total };
	} finally {
		await handle.close();
	}
}

export async function readVideoChunk(storage: InternalStorageService, file: VideoFile, request: Range): Promise<VideoChunk> {
	const size = videoSize(file, request);
	check(size > 0 || (file.isLink && !file.storedInternal));
	const { offset, length } = request;
	const end = Math.min(offset + length, size || VIDEO_TOTAL_BYTES) - 1;
	if (file.storedInternal) check(file.accessKey && !file.isLink);
	const { data, total } = file.storedInternal
		? await internal(storage, file.accessKey!, offset, end, size)
		: await external(file, offset, end, size);
	return { data: data.toString('base64'), type: file.type, offset, total };
}
