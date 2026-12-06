/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { RenderResult } from '@testing-library/vue';
import type { entities } from 'misskey-js';
import MkUserPopup from '@/components/MkUserPopup.vue';
import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return { prefer: { s: { animation: false, disableShowingAnimatedImages: false }, r: { showMusicStatusInUserPreview: ref(true), showMusicStatusInNoteHeader: ref(false) } } };
});
vi.mock('@/i.js', () => ({ $i: null }));
vi.mock('@/os.js', () => ({ claimZIndex: () => 10, popup: vi.fn(), popupMenu: vi.fn() }));
vi.mock('@/i18n.js', () => ({ i18n: {
	ts: { notes: 'Notes', following: 'Following', followers: 'Followers', noAccountDescription: 'No description', _nowPlaying: { playing: '再生中' } },
	tsx: { _nowPlaying: { trackLabel: ({ title, artist }: { title: string; artist: string }) => `${title} / ${artist}` } },
} }));
vi.mock('@/components/MkFollowButton.vue', () => ({ default: { template: '<button/>' } }));
vi.mock('@/utility/get-user-menu.js', () => ({ getUserMenu: vi.fn() }));
vi.mock('@/utility/isFfVisibleForMe.js', () => ({ isFollowingVisibleForMe: () => true, isFollowersVisibleForMe: () => true }));
vi.mock('@/utility/media-proxy.js', () => ({ getStaticImageUrl: (url: string) => url, getProxiedImageUrl: (url: string) => url }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/composables/use-now-playing.js', async () => {
	const { computed } = await import('vue');
	return { useNowPlaying: (getUser: () => unknown) => computed(() => getUser() ? { title: 'Current song', artist: 'Current artist', album: null, imageUrl: null, url: 'https://www.last.fm/music/Artist/_/Song' } : null) };
});

const partialUser: Partial<entities.UserDetailed> = { id: 'alice', username: 'alice', name: 'Alice', host: 'paired.example', avatarUrl: 'https://example.test/avatar.png', bannerUrl: null,
	avatarBlurhash: null, emojis: {}, onlineStatus: 'unknown',
	avatarDecorations: [], description: 'Profile description', hasMusicStatus: true, notesCount: 1, followingCount: 2, followersCount: 3 };
const user = partialUser as entities.UserDetailed;
const global = { directives: { tooltip: {} }, stubs: {
	MkA: { props: ['to'], template: '<a :href="to"><slot/></a>' }, MkAvatar: true, MkLoading: true,
	MkUserName: { template: '<span>Alice</span>' }, MkAcct: { template: '<span>@alice</span>' }, Mfm: { props: ['text'], template: '<div>{{ text }}</div>' },
} };

describe('music in a user hover card', () => {
	let view: RenderResult | undefined;
	beforeEach(() => { prefer.r.showMusicStatusInUserPreview.value = true; vi.mocked(misskeyApi).mockResolvedValue(user); });
	afterEach(() => { view?.unmount(); vi.clearAllMocks(); });

	test('shows playback after the hovered user loads even when name-right playback is hidden', async () => {
		view = render(MkUserPopup, { props: { q: 'alice', showing: true, source: document.body }, global });
		await waitFor(() => { expect(view!.queryByText('Current song')).not.toBeNull(); });
		expect(view.getByText('Current artist')).not.toBeNull();
		expect(view.getByText('Profile description')).not.toBeNull();
		expect(prefer.r.showMusicStatusInNoteHeader.value).toBe(false);
	});

	test('updates an open card when its own display option is toggled', async () => {
		prefer.r.showMusicStatusInUserPreview.value = false;
		view = render(MkUserPopup, { props: { q: user, showing: true, source: document.body }, global });
		await nextTick();
		expect(view.queryByText('Current song')).toBeNull();
		expect(view.queryByText('Alice')).not.toBeNull();
		prefer.r.showMusicStatusInUserPreview.value = true;
		await nextTick();
		expect(view.queryByText('Current song')).not.toBeNull();
		await view.rerender({ showing: false });
		expect(view.queryByText('Current song')).toBeNull();
	});
});
