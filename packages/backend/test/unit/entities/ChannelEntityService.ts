/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test } from 'vitest';
import { mock, mockDeep } from 'vitest-mock-extended';
import { In } from 'typeorm';
import type { Repository } from 'typeorm';
import type { Config } from '@/config.js';
import type { RoleService } from '@/core/RoleService.js';
import type { MiChannelPlacementPin } from '@/models/NotePlacement.js';
import { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import type { ChannelFavoritesRepository, ChannelFollowingsRepository, ChannelMutingRepository, ChannelsRepository, DriveFilesRepository, MiChannel, MiNote, NotesRepository } from '@/models/_.js';
import type { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import type { IdService } from '@/core/IdService.js';

describe('ChannelEntityService pinned notes', () => {
	const pinIds = Array.from({ length: 50 }, (_, i) => `note${i}`);
	const channel = mock<MiChannel>({ id: 'channel1', bannerId: null, lastNotedAt: null, pinnedNoteIds: [...pinIds, 'extra'] });
	const firstNote = mock<MiNote>({ id: pinIds[0] });
	const lastNote = mock<MiNote>({ id: pinIds[49] });

	let notes: ReturnType<typeof mock<NotesRepository>>;
	let noteEntities: ReturnType<typeof mock<NoteEntityService>>;
	let service: ChannelEntityService;

	beforeEach(() => {
		notes = mock<NotesRepository>();
		notes.findBy.mockResolvedValue([lastNote, firstNote]);
		notes.find.mockResolvedValue([lastNote, firstNote]);

		noteEntities = mock<NoteEntityService>();
		type PackedNote = Awaited<ReturnType<NoteEntityService['packMany']>>[number];
		noteEntities.packMany.mockImplementation(async entries => entries.map(note => mock<PackedNote>({ id: note.id })));

		const channels = mockDeep<ChannelsRepository>();
		const placementPins = mock<Repository<MiChannelPlacementPin>>();
		placementPins.find.mockResolvedValue([]);
		channels.manager.getRepository.mockReturnValue(placementPins);
		channels.find.mockResolvedValue([]);
		const driveFiles = mock<DriveFilesRepository>();
		driveFiles.findBy.mockResolvedValue([]);
		const ids = mock<IdService>();
		ids.parse.mockReturnValue({ date: new Date(0) });

		service = new ChannelEntityService(
			channels, mock<ChannelFollowingsRepository>(), mock<ChannelFavoritesRepository>(),
			mock<ChannelMutingRepository>(), notes, driveFiles, noteEntities, mock<DriveFileEntityService>(), ids,
			mock<Config>({ url: 'https://example.test' }), mock<RoleService>(),
		);
	});

	test('queries and returns only the allowed prefix of stored pins', async () => {
		const result = await service.pack(channel, null, true);

		expect(notes.findBy).toHaveBeenCalledWith({ id: In(pinIds) });
		expect(result.pinnedNoteIds).toEqual(pinIds);
		expect(result.pinnedNotes?.map(note => note.id)).toEqual([firstNote.id, lastNote.id]);
	});

	test('bounds detailed batch loading and keeps the first occurrence of each pin', async () => {
		const duplicatePins = mock<MiChannel>({ id: 'channel2', bannerId: null, lastNotedAt: null, pinnedNoteIds: [lastNote.id, firstNote.id, lastNote.id] });
		const [result, duplicateResult] = await service.packMany([channel, duplicatePins], null, true);

		expect(notes.find).toHaveBeenCalledWith({ where: { id: In(pinIds) } });
		expect(result.pinnedNotes?.map(note => note.id)).toEqual([firstNote.id, lastNote.id]);
		expect(duplicateResult.pinnedNoteIds).toEqual([lastNote.id, firstNote.id]);
		expect(duplicateResult.pinnedNotes?.map(note => note.id)).toEqual([lastNote.id, firstNote.id]);
	});

	test('skips fetching pins for summaries', async () => {
		const result = await service.pack(channel);
		const [batchResult] = await service.packMany([channel]);

		expect(notes.findBy).not.toHaveBeenCalled();
		expect(notes.find).not.toHaveBeenCalled();
		expect(noteEntities.packMany).not.toHaveBeenCalled();
		expect(result.pinnedNoteIds).toEqual(pinIds);
		expect(batchResult.pinnedNoteIds).toEqual(pinIds);
		expect(result.pinnedNotes).toBeUndefined();
		expect(batchResult.pinnedNotes).toBeUndefined();
	});
});
