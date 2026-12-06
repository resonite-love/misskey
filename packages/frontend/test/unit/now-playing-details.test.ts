/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { RenderResult } from '@testing-library/vue';
import MkNowPlaying from '@/components/MkNowPlaying.vue';
import MkNowPlayingTooltip from '@/components/MkNowPlayingTooltip.vue';
import * as os from '@/os.js';

vi.mock('@/os.js', () => ({ popup: vi.fn(() => ({ dispose: vi.fn() })) }));
vi.mock('@/utility/media-proxy.js', () => ({ getProxiedImageUrl: (url: string) => url }));
vi.mock('@/i18n.js', () => ({ i18n: {
	ts: { _nowPlaying: { playing: '再生中' } },
	tsx: { _nowPlaying: { trackLabel: ({ title, artist }: { title: string; artist: string }) => `${title} / ${artist}` } },
} }));

const track = { title: 'A very long song title that must remain complete in the tooltip', artist: 'The artist', album: 'The album', url: 'https://www.last.fm/music/test', imageUrl: null };

describe('music details', () => {
	let view: RenderResult | undefined;
	afterEach(() => { view?.unmount(); vi.useRealTimers(); vi.clearAllMocks(); });

	test('icon-only mode hides visible song text but retains accessible details and the hover popup', async () => {
		vi.useFakeTimers();
		view = render(MkNowPlaying, { props: { track, iconOnly: true } });
		await nextTick();
		const link = view.getByRole('link', { name: `${track.title} / ${track.artist}` });
		expect(link.textContent).not.toContain(track.title);
		expect(link.querySelector('.ti-music')).not.toBeNull();
		await fireEvent.mouseOver(link);
		await vi.advanceTimersByTimeAsync(300);
		expect(os.popup).toHaveBeenCalledTimes(1);
		expect(vi.mocked(os.popup).mock.calls[0][1]).toMatchObject({ track });
	});

	test('shows details after hovering and closes on leave or track replacement', async () => {
		vi.useFakeTimers();
		view = render(MkNowPlaying, { props: { track } });
		await nextTick();
		const link = view.container.querySelector('a')!;
		await fireEvent.mouseOver(link);
		expect(os.popup).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(300);
		expect(os.popup).toHaveBeenCalledTimes(1);
		const details = vi.mocked(os.popup).mock.calls[0][1] as { showing: { value: boolean }; track: typeof track };
		expect(details.track).toEqual(track);
		expect(details.showing.value).toBe(true);
		expect(link.getAttribute('aria-describedby')).not.toBeNull();
		await fireEvent.mouseLeave(link);
		expect(details.showing.value).toBe(false);
		await fireEvent.mouseOver(link);
		await vi.advanceTimersByTimeAsync(300);
		const next = vi.mocked(os.popup).mock.calls[1][1] as { showing: { value: boolean } };
		await view.rerender({ track: { ...track } });
		expect(next.showing.value).toBe(true);
		await view.rerender({ track: { ...track, title: 'Next song' } });
		expect(next.showing.value).toBe(false);
	});

	test('renders the full song, artist and album in the detail popup', () => {
		view = render(MkNowPlayingTooltip, {
			props: { track, id: 'details', showing: true, anchorElement: window.document.body },
			global: { stubs: { MkTooltip: { template: '<div><slot/></div>' }, MkNowPlayingCover: true } },
		});
		expect(view.getByRole('tooltip').textContent).toContain(track.title);
		expect(view.getByRole('tooltip').textContent).toContain(track.artist);
		expect(view.getByRole('tooltip').textContent).toContain(track.album);
	});

	test('opens for keyboard focus and closes on Escape or activating the link', async () => {
		view = render(MkNowPlaying, { props: { track } });
		const link = view.container.querySelector('a')!;
		vi.spyOn(link, 'matches').mockReturnValue(true);
		await fireEvent.focus(link);
		const first = vi.mocked(os.popup).mock.calls[0][1] as { showing: { value: boolean } };
		expect(first.showing.value).toBe(true);
		await fireEvent.keyDown(link, { key: 'Escape' });
		expect(first.showing.value).toBe(false);
		await fireEvent.focus(link);
		const second = vi.mocked(os.popup).mock.calls[1][1] as { showing: { value: boolean } };
		await fireEvent.click(link);
		expect(second.showing.value).toBe(false);
	});
});
