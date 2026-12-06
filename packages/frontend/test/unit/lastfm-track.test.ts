/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, waitFor } from '@testing-library/vue';
import { h } from 'vue';
import type { RenderResult } from '@testing-library/vue';
import MkLastFmTrackCard from '@/components/MkLastFmTrackCard.vue';
import { parseLastFmTrackUrl, getLastFmTrackInfo, getSharedLastFmTrackUrl } from '@/utility/lastfm-track.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/utility/media-proxy.js', () => ({ getProxiedImageUrl: (url: string) => `/proxy/preview.webp?url=${encodeURIComponent(url)}` }));
vi.mock('@/preferences.js', () => ({ prefer: { s: { dataSaver: { urlPreviewThumbnail: false } } } }));
vi.mock('@/i18n.js', () => ({ i18n: { ts: { _nowPlaying: { lastFm: 'Last.fm' } }, tsx: { _nowPlaying: { openTrack: ({ title }: { title: string }) => `Open ${title}` } } } }));

const url = 'https://www.last.fm/music/King+Gnu/_/GO+GHOST';
const track = { ...parseLastFmTrackUrl(url)!, album: 'Go Ghost', imageUrl: 'https://lastfm-img.freetls.fastly.net/cover.png' };
let view: RenderResult | undefined;
afterEach(() => { view?.unmount(); vi.clearAllMocks(); prefer.s.dataSaver.urlPreviewThumbnail = false; });

describe('Last.fm track cards', () => {
	test('only previews the original share while that exact music link remains in the draft', () => {
		expect(getSharedLastFmTrackUrl(url, `A comment\n${url}`)).toBe(track.url);
		expect(getSharedLastFmTrackUrl(url, track.url)).toBe(track.url);
		expect(getSharedLastFmTrackUrl(url, `${url}2`)).toBeNull();
		expect(getSharedLastFmTrackUrl(url, 'No URL anymore')).toBeNull();
		expect(getSharedLastFmTrackUrl(undefined, url)).toBeNull();
	});
	test.each([url, 'http://last.fm/music/King%20Gnu/_/GO%20GHOST?utm_source=test#fragment', 'https://www.last.fm/ja/music/King+Gnu/_/GO+GHOST', 'https://www.last.fm/music/+noredirect/King+Gnu/_/GO+GHOST'])('normalizes track links: %s', link => {
		expect(parseLastFmTrackUrl(link)).toMatchObject({ title: 'GO GHOST', artist: 'King Gnu', url: 'https://www.last.fm/music/King%20Gnu/_/GO%20GHOST' });
	});
	test.each(['https://last.fm.evil.example/music/a/_/b', 'javascript:alert(1)', 'https://user@last.fm/music/a/_/b', 'https://last.fm/music/Artist', 'https://last.fm/music/a/_/%zz'])('does not turn unrelated or malformed URLs into music cards: %s', link => {
		expect(parseLastFmTrackUrl(link)).toBeNull();
	});
	test('reuses metadata requests for the same normalized track', async () => {
		vi.mocked(misskeyApi).mockResolvedValue(track);
		const parsed = parseLastFmTrackUrl(url)!;
		expect(await Promise.all([getLastFmTrackInfo(parsed), getLastFmTrackInfo(parsed)])).toEqual([track, track]);
		expect(misskeyApi).toHaveBeenCalledTimes(1);
	});
	test('renders a music card with artwork, artist and album', () => {
		view = render(MkLastFmTrackCard, { props: { url, initialTrack: track } });
		expect(view.getByTestId('lastfm-track-card').textContent).toContain('Last.fm');
		expect(view.getByText('GO GHOST')).not.toBeNull();
		expect(view.getByText('King Gnu')).not.toBeNull();
		expect(view.getByText('Go Ghost')).not.toBeNull();
		expect(view.getByRole('link').getAttribute('href')).toBe(track.url);
		expect(view.container.querySelector('img')?.getAttribute('src')).toMatch(/^\/proxy\//);
	});
	test.each(['Enter', 'Tab'])('preserves native %s behavior without triggering parent note shortcuts', key => {
		const parentKeydown = vi.fn();
		view = render({ setup: () => () => h('div', { onKeydown: parentKeydown }, [h(MkLastFmTrackCard, { url, initialTrack: track })]) });
		const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
		view.getByRole('link').dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
		expect(parentKeydown).not.toHaveBeenCalled();
	});
	test('keeps a usable card when metadata is unavailable', async () => {
		vi.mocked(misskeyApi).mockRejectedValue(new Error('unavailable'));
		view = render(MkLastFmTrackCard, { props: { url: 'https://www.last.fm/music/Unavailable/_/Song' } });
		await waitFor(() => expect(view!.getByText('Song')).not.toBeNull());
		expect(view.getByText('Unavailable')).not.toBeNull();
		expect(view.container.querySelector('img')).toBeNull();
	});
	test('honors the URL thumbnail data-saver setting', () => {
		prefer.s.dataSaver.urlPreviewThumbnail = true;
		view = render(MkLastFmTrackCard, { props: { url, initialTrack: track } });
		expect(view.container.querySelector('img')).toBeNull();
	});
});
