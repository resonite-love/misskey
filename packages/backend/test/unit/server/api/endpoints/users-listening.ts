/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import ListeningEndpoint from '@/server/api/endpoints/users/listening.js';
import type { GridspaceNowPlayingService } from '@/core/gridspace/GridspaceNowPlayingService.js';
import type { MiLocalUser } from '@/models/User.js';

function endpoint() {
	const listening = vi.fn().mockResolvedValue([]);
	return { listening, instance: new ListeningEndpoint({ listening } as unknown as GridspaceNowPlayingService) };
}

describe('users/listening', () => {
	test('uses the default limit and forwards the authenticated viewer', async () => {
		const { instance, listening } = endpoint();
		await instance.exec({}, null, null);
		expect(listening).toHaveBeenLastCalledWith(10, null);
		const viewer = { id: 'viewer' } as MiLocalUser;
		await instance.exec({ limit: 1 }, viewer, null);
		expect(listening).toHaveBeenLastCalledWith(1, viewer);
	});

	test.each([0, 21, 1.5])('rejects an invalid limit %s', async limit => {
		const { instance, listening } = endpoint();
		await expect(instance.exec({ limit }, null, null)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(listening).not.toHaveBeenCalled();
	});
});
