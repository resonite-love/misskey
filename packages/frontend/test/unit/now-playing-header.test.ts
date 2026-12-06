/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { RenderResult } from '@testing-library/vue';
import type { entities } from 'misskey-js';
import { prefer } from '@/preferences.js';
import MkNoteHeader from '@/components/MkNoteHeader.vue';

vi.mock('@/os.js', () => ({ popup: vi.fn(() => ({ dispose: vi.fn() })) }));

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return { prefer: { r: { showMusicStatusInNoteHeader: ref(true), musicStatusIconOnly: ref(false) } } };
});
vi.mock('@/composables/use-now-playing.js', async () => {
	const { computed } = await import('vue');
	return { useNowPlaying: (getUser: () => unknown) => computed(() => getUser() ? { title: 'Current song', artist: 'Artist', url: 'https://www.last.fm/music/test' } : null) };
});

describe('music in the note header', () => {
	let view: RenderResult | undefined;
	afterEach(() => view?.unmount());
	test('keeps the name/time and replaces only the ID, then restores it immediately when disabled', async () => {
		prefer.r.showMusicStatusInNoteHeader.value = true;
		prefer.r.musicStatusIconOnly.value = false;
		view = render(MkNoteHeader, {
			props: { note: { id: 'note', createdAt: '2026-12-06T00:00:00Z', visibility: 'public', user: { id: 'alice', name: 'Display name', username: 'alice', host: null } } as entities.Note },
			global: {
				directives: { 'user-preview': {}, tooltip: {} },
				stubs: {
					MkA: { template: '<a><slot/></a>' },
					MkUserName: { template: '<span>Display name</span>' },
					MkAcct: { template: '<span>@alice</span>' },
					MkTime: { template: '<span>1m</span>' },
					MkNowPlaying: { props: ['iconOnly'], template: '<span v-if="iconOnly" data-music-icon>♪</span><span v-else>Current song</span>' },
				},
			},
		});
		expect(view.queryByText('Display name')).not.toBeNull();
		expect(view.queryByText('Current song')).not.toBeNull();
		expect(view.queryByText('@alice')).toBeNull();
		expect(view.queryByText('1m')).not.toBeNull();
		prefer.r.musicStatusIconOnly.value = true;
		await nextTick();
		expect(view.queryByText('Current song')).toBeNull();
		expect(view.container.querySelector('[data-music-icon]')).not.toBeNull();
		expect(view.queryByText('@alice')).toBeNull();
		expect(view.queryByText('Display name')).not.toBeNull();
		prefer.r.showMusicStatusInNoteHeader.value = false;
		await nextTick();
		expect(view.queryByText('Current song')).toBeNull();
		expect(view.container.querySelector('[data-music-icon]')).toBeNull();
		expect(view.queryByText('@alice')).not.toBeNull();
		expect(view.queryByText('Display name')).not.toBeNull();
	});
});
