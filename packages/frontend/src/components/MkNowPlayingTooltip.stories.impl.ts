/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkNowPlayingTooltip from './MkNowPlayingTooltip.vue';

export const Default = {
	render(args) {
		return { components: { MkNowPlayingTooltip }, setup() { return { args }; }, template: '<MkNowPlayingTooltip v-bind="args"/>' };
	},
	args: {
		id: 'now-playing-details', showing: true, anchorElement: window.document.body,
		track: {
			title: 'とても長い曲名でも省略せず全文を表示するためのサンプル', artist: 'アーティスト', album: 'アルバム',
			url: 'https://www.last.fm/music/test', imageUrl: null,
		},
	},
} satisfies StoryObj<typeof MkNowPlayingTooltip>;
