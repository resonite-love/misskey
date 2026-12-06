/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { GridspacePrivateService } from './GridspacePrivateService.js';
import type { PrivatePeerRequest } from './private-protocol.js';

test.each([true, false].flatMap(rootAllowed => [true, false].map(relatedAllowed => ({ rootAllowed, relatedAllowed }))))(
	'post-pack checks run independently and honor root/nested revocation: %j', async ({ rootAllowed, relatedAllowed }) => {
		const now = Date.now();
		const parent = { id: 'parent', userId: 'viewer', replyId: 'related', renoteId: null, channelId: null };
		const related = { id: 'related', userId: 'author', user: { id: 'author', makeNotesHiddenBefore: -12 } };
		const builder = { select: vi.fn().mockReturnThis(), andWhere: vi.fn().mockReturnThis() };
		let release!: (rows: typeof parent[]) => void;
		const blockedRoot = new Promise<typeof parent[]>(resolve => { release = resolve; });
		const pack = vi.fn(async () => ({ ...parent, filterActors: [] }));
		const read = vi.fn().mockResolvedValueOnce([related]).mockImplementationOnce(() => blockedRoot).mockImplementationOnce(async () => {
			expect(pack).toHaveBeenCalledOnce();
			return relatedAllowed ? [related] : [];
		});
		const service = Object.assign(Object.create(GridspacePrivateService.prototype), {
			authorizeRead: vi.fn(async () => ({ localUserId: 'viewer', initiator: false })), sourceNotes: async () => [parent],
			query: () => builder, search: { read }, pack, extendedReactions: { show: async () => [] },
			ids: { parse: () => ({ date: new Date(now - 10_000) }) },
		}) as GridspacePrivateService;
		const pending = service.peerNotes({ mode: 'profile' } as PrivatePeerRequest);
		try {
			// The related check must start even while the root query is blocked.
			await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
			release(rootAllowed ? [parent] : []);
			const page = await pending;
			expect(page.notes).toHaveLength(rootAllowed ? 1 : 0);
			if (rootAllowed) expect(page.notes[0].replyId).toBe(relatedAllowed ? 'related' : null);
			expect(page.validForMs).toBeGreaterThan(relatedAllowed ? 0 : 59_000);
			expect(page.validForMs).toBeLessThanOrEqual(relatedAllowed ? 2000 : 60_000);
		} finally {
			release([]);
			await pending;
		}
	},
);
