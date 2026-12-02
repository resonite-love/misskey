/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { In } from 'typeorm';
import { MiNote, MiUser } from '@/models/_.js';
import type { MiGridspacePlacementTarget } from '@/models/GridspacePlacement.js';
import { GridspacePlacementService } from './GridspacePlacementService.js';

test.each(['public', 'home'] as const)('rebuilds a %s original for peer publication without changing its audience', async visibility => {
	const note = { id: 'note', userId: 'author', visibility, includeDefault: true, text: 'Home content', cw: 'Warning', fileIds: [] };
	const findNote = vi.fn().mockResolvedValue(note);
	const currentActorCredential = vi.fn().mockResolvedValue({ actorId: 'author' });
	const service = Object.assign(Object.create(GridspacePlacementService.prototype), {
		db: { getRepository: (entity: unknown) => {
			if (entity === MiNote) return { findOneBy: findNote };
			if (entity === MiUser) return { findOneBy: async () => ({ id: 'author' }) };
			throw new Error('Unexpected repository');
		} }, currentActorCredential,
	}) as GridspacePlacementService;
	const row = { noteId: 'note', authorId: 'author' } as MiGridspacePlacementTarget;
	expect(await service['sourcePreview'](row)).toEqual({ text: 'Home content', cw: 'Warning', pollChoices: [], files: [] });
	expect(findNote).toHaveBeenCalledWith({ id: 'note', userId: 'author', multiNoteKind: 'root', visibility: In(['public', 'home']) });
	expect(currentActorCredential).toHaveBeenCalledOnce();
	expect(note.visibility).toBe(visibility);
	note.includeDefault = false;
	if (visibility === 'home') await expect(service['sourcePreview'](row)).rejects.toThrow();
});
