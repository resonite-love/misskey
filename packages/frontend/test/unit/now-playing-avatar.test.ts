/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { RenderResult } from '@testing-library/vue';
import type { entities } from 'misskey-js';
import MkAvatar from '@/components/global/MkAvatar.vue';
import { prefer } from '@/preferences.js';

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return { prefer: {
		r: { showMusicStatusInNoteHeader: ref(true), showMusicStatusRing: ref(true) },
		s: { animation: false, squareAvatars: false, showAvatarDecorations: true, enableHighQualityImagePlaceholders: false, disableShowingAnimatedImages: false, dataSaver: { avatar: false } },
	} };
});
vi.mock('@/composables/use-now-playing.js', async () => {
	const { computed } = await import('vue');
	return { useNowPlaying: (getUser: () => unknown) => computed(() => getUser() ? { title: 'Song' } : null) };
});
vi.mock('@/components/global/MkA.vue', () => ({ default: { template: '<a><slot/></a>' } }));
vi.mock('@/components/MkUserOnlineIndicator.vue', () => ({ default: { template: '<span data-online/>' } }));
vi.mock('@/components/MkImgWithBlurhash.vue', () => ({ default: { template: '<img/>' } }));
vi.mock('@/utility/media-proxy.js', () => ({ getStaticImageUrl: (url: string) => url }));

const user = { id: 'alice', username: 'alice', host: null, avatarUrl: 'https://example.test/avatar.png', avatarBlurhash: null,
	avatarDecorations: [{ id: 'decoration', url: 'https://example.test/decoration.png', angle: 0, flipH: false, offsetX: 0, offsetY: 0 }] } as entities.User;

describe('music avatar ring preferences', () => {
	let view: RenderResult | undefined;
	beforeEach(() => { prefer.r.showMusicStatusInNoteHeader.value = true; prefer.r.showMusicStatusRing.value = true; });
	afterEach(() => { view?.unmount(); });

	test.each([false, true])('hides both fetched and explicit playing rings when music is hidden; explicit=%s', async nowPlaying => {
		view = render(MkAvatar, { props: { user, musicStatus: true, nowPlaying }, global: { directives: { 'user-preview': {} } } });
		expect(view.container.querySelector('[class*="musicRing"]')).not.toBeNull();
		prefer.r.showMusicStatusInNoteHeader.value = false;
		await nextTick();
		expect(view.container.querySelector('[class*="musicRing"]')).toBeNull();
		// Music visibility must not remove an unrelated user-selected avatar decoration.
		expect(view.container.querySelector('img[src="https://example.test/decoration.png"]')).not.toBeNull();
	});

	test('can hide only the ring while keeping the name-right music preference enabled', async () => {
		view = render(MkAvatar, { props: { user, nowPlaying: true }, global: { directives: { 'user-preview': {} } } });
		prefer.r.showMusicStatusRing.value = false;
		await nextTick();
		expect(view.container.querySelector('[class*="musicRing"]')).toBeNull();
		expect(prefer.r.showMusicStatusInNoteHeader.value).toBe(true);
	});
});
