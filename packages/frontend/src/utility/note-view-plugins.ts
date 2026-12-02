/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import type { entities } from 'misskey-js';
import { toRaw } from 'vue';
import { getPluginHandlers } from '@/plugin.js';
import { deepClone } from '@/utility/clone.js';

const processedNotes = new WeakSet<entities.Note>();

/** Run the same display hooks for normal notes and delegated note views. */
export function applyNoteViewPlugins(note: entities.Note): entities.Note | null {
	let result: entities.Note | null = deepClone(note);
	// Reply/quote composers can receive an already transformed display note.
	// Track only outputs, so fresh views of the same API input still run their hooks.
	if (processedNotes.has(toRaw(note))) {
		processedNotes.add(result);
		return result;
	}
	for (const interruptor of getPluginHandlers('note_view_interruptor')) {
		if (result == null) return null;
		try {
			result = interruptor.handler(result);
			if (result == null) return null;
		} catch (error) {
			console.error(error);
		}
	}
	processedNotes.add(toRaw(result));
	return result;
}
