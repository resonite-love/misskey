/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import type { RenderResult } from '@testing-library/vue';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';

vi.mock('@/utility/media-proxy.js', () => ({ getProxiedImageUrl: (url: string) => `/proxy/image.webp?url=${encodeURIComponent(url)}` }));

describe('music cover', () => {
	let view: RenderResult | undefined;
	afterEach(() => view?.unmount());
	test('uses the image proxy and falls back after an error, then retries a new cover', async () => {
		view = render(MkNowPlayingCover, { props: { imageUrl: 'https://lastfm-img.freetls.fastly.net/first.png' } });
		const image = view.container.querySelector('img')!;
		expect(image.getAttribute('src')).toMatch(/^\/proxy\/image.webp\?url=/);
		await fireEvent.error(image);
		expect(view.container.querySelector('img')).toBeNull();
		expect(view.container.querySelector('.ti-music')).not.toBeNull();
		await view.rerender({ imageUrl: 'https://lastfm-img.freetls.fastly.net/second.png' });
		expect(view.container.querySelector('img')?.getAttribute('src')).toContain('second.png');
	});
	test.each([null, '', 'javascript:alert(1)'])('shows an icon without available HTTPS artwork: %s', imageUrl => {
		view = render(MkNowPlayingCover, { props: { imageUrl } });
		expect(view.container.querySelector('img')).toBeNull();
		expect(view.container.querySelector('.ti-music')).not.toBeNull();
	});
});
