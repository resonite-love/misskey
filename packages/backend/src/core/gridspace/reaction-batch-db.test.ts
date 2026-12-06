/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { DataSource, type FindOperator, type QueryRunner } from 'typeorm';
import { loadConfig } from '@/config.js';
import type { MiNote } from '@/models/Note.js';
import { GridspaceReactionService } from './GridspaceReactionService.js';
import type { ReactionPeerRequest } from './reaction-protocol.js';

const config = loadConfig();
const db = new DataSource({ type: 'postgres', host: config.db.host, port: config.db.port, username: config.db.user,
	password: config.db.pass, database: config.db.db });
let runner: QueryRunner;
let service: GridspaceReactionService;
let query: ReturnType<typeof vi.fn>;
let findUsers: ReturnType<typeof vi.fn>;
const notes = Array.from({ length: 100 }, (_, i) => ({ id: `n${i}`, userHost: i % 2 ? 'r.example' : null,
	uri: i % 2 ? `https://r.example/notes/${i}` : null, reactionAcceptance: null } as unknown as MiNote));

beforeAll(async () => {
	await db.initialize(); runner = db.createQueryRunner(); await runner.connect();
	await runner.query('CREATE TEMP TABLE "user" (id varchar PRIMARY KEY, uri varchar, host varchar, username varchar, name varchar, "avatarId" varchar, "avatarUrl" varchar)');
	await runner.query('CREATE TEMP TABLE note_reaction (id varchar PRIMARY KEY, "noteId" varchar, "userId" varchar, reaction varchar)');
	await runner.query('CREATE TEMP TABLE extended_note_reaction (LIKE note_reaction INCLUDING DEFAULTS)');
	await runner.query(`INSERT INTO "user" (id, host, username) VALUES ('local',NULL,'local'),('peer','r.example','peer'),('external','other.example','external')`);
	await runner.query(`INSERT INTO "user" (id,username) SELECT 'extra' || i, 'extra' || i FROM generate_series(1,25) i`);
	for (const [i, note] of notes.entries()) {
		if (i === 0) continue;
		await runner.query(`INSERT INTO note_reaction VALUES ($1,$2,'local','like'),($3,$2,'peer','👍'),($4,$2,'external','🎉')`, [`a${i}`, note.id, `b${i}`, `c${i}`]);
		await runner.query(`INSERT INTO extended_note_reaction VALUES ($1,$2,'local','👍'),($3,$2,'local','🎉')`, [`d${i}`, note.id, `e${i}`]);
	}
	await runner.query(`INSERT INTO extended_note_reaction SELECT 'z' || lpad(i::text,2,'0'),'n1','extra' || i,'👍' FROM generate_series(1,25) i`);
	query = vi.fn((sql: string, params?: unknown[]) => runner.query(sql, params));
	findUsers = vi.fn(({ id }: { id: FindOperator<string> }) => runner.query('SELECT * FROM "user" WHERE id = ANY($1::varchar[])', [id.value]));
	service = Object.assign(Object.create(GridspaceReactionService.prototype), {
		peer: { origin: 'https://g.example', peerOrigin: 'https://r.example' },
		db: { query, getRepository: () => ({ findBy: findUsers }) },
		emojis: { populateEmojis: async () => ({}), localEmojisCache: { fetch: async () => new Map() } },
		users: { getIdenticonUrl: () => 'https://g.example/identicon' },
	}) as GridspaceReactionService;
});

afterAll(async () => { await runner?.release(); if (db.isInitialized) await db.destroy(); });

test.each([1, 30, 100].flatMap(size => [true, false].map(withPreviews => ({ size, withPreviews }))))(
	'batched counts preserve ownership, deduplication, revisions and top-20 previews: %j', async ({ size, withPreviews }) => {
		const page = notes.slice(0, size);
		const input: ReactionPeerRequest = { mode: 'show', uris: [], withPreviews };
		const expected = [];
		for (const note of page) expected.push(await service['snapshot'](note, input));
		query.mockClear(); findUsers.mockClear();
		const actual = await service['snapshots'](page, input);
		expect(actual).toEqual(expected);
		expect(query).toHaveBeenCalledTimes(withPreviews ? 2 : 1);
		expect(findUsers.mock.calls.length).toBeLessThanOrEqual(withPreviews ? 1 : 0);
		if (withPreviews && size > 1) expect(actual[1].previews).toHaveLength(20);
	},
);

test('empty pages issue no queries', async () => {
	query.mockClear();
	await expect(service['snapshots']([], { mode: 'show', uris: [] })).resolves.toEqual([]);
	expect(query).not.toHaveBeenCalled();
});

test('ordinary preview batches keep the same ordering and cap as individual reads', async () => {
	const page = notes.slice(0, 30);
	const expected = [];
	for (const note of page) expected.push(await service['previews'](note, false));
	query.mockClear(); findUsers.mockClear();
	const actual = await service['previewBatch'](page, false);
	expect(page.map(note => actual.get(note.id) ?? [])).toEqual(expected);
	expect(query).toHaveBeenCalledOnce(); expect(findUsers).toHaveBeenCalledOnce();
});
