/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mock, mockDeep } from 'vitest-mock-extended';
import type { Config } from '@/config.js';
import type { EntityManager } from 'typeorm';
import { replacePlacementPins } from '@/core/gridspace/timeline/placement-change.js';
import ChannelsUpdate from '@/server/api/endpoints/channels/update.js';
import type { ChannelsRepository, DriveFilesRepository, MiChannel } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import type { RoleService } from '@/core/RoleService.js';

vi.mock('@/core/gridspace/timeline/placement-change.js', () => ({
	replacePlacementPins: vi.fn(),
	recordChannelPolicy: vi.fn(),
}));

describe('channels/update pinned notes', () => {
	const channelId = 'channel1';
	const owner = mock<MiLocalUser>({ id: 'owner1' });
	const pinIds = Array.from({ length: 50 }, (_, i) => `note${i}`);

	let channels: ReturnType<typeof mock<ChannelsRepository>>;
	let endpoint: ChannelsUpdate;
	let manager: ReturnType<typeof mock<EntityManager>>;
	const config = mock<Config>({ url: 'https://example.test', id: 'aidx' });

	beforeEach(() => {
		vi.mocked(replacePlacementPins).mockReset();
		channels = mockDeep<ChannelsRepository>();
		manager = mock<EntityManager>();
		vi.mocked(channels.manager.transaction).mockImplementation(async (work: unknown) => (work as (manager: EntityManager) => Promise<unknown>)(manager));
		channels.findOneBy.mockResolvedValue(mock<MiChannel>({ id: channelId, userId: owner.id }));
		const roles = mock<RoleService>();
		roles.isModerator.mockResolvedValue(false);
		endpoint = new ChannelsUpdate(channels, mock<DriveFilesRepository>(), mock<ChannelEntityService>(), roles, config);
	});

	test('accepts a list at the limit without changing its order', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: pinIds }, owner, null);

		expect(replacePlacementPins).toHaveBeenCalledWith(manager, channelId, config.url, config.id, { ids: pinIds, uris: undefined });
	});

	test('rejects a list above the limit before saving it', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: [...pinIds, 'extra'] }, owner, null))
			.rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(replacePlacementPins).not.toHaveBeenCalled();
		expect(channels.manager.transaction).not.toHaveBeenCalled();
	});

	test('rejects duplicate pins before saving them', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: ['note1', 'note1'] }, owner, null))
			.rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(replacePlacementPins).not.toHaveBeenCalled();
		expect(channels.manager.transaction).not.toHaveBeenCalled();
	});

	test('allows the owner to clear all pins', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: [] }, owner, null);

		expect(replacePlacementPins).toHaveBeenCalledWith(manager, channelId, config.url, config.id, { ids: [], uris: undefined });
	});
});
