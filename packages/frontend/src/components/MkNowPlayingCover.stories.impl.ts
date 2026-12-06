/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkNowPlayingCover from './MkNowPlayingCover.vue';

export const Default = {
	render(args) {
		return { components: { MkNowPlayingCover }, setup() { return { args }; }, template: '<MkNowPlayingCover v-bind="args"/>' };
	},
	args: { imageUrl: 'https://lastfm-img.freetls.fastly.net/i/u/300x300/79657aa7ad49ec272061d8fac82b2643.png', size: 72 },
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkNowPlayingCover>;

export const Unavailable = { ...Default, args: { imageUrl: null, size: 72 } } satisfies StoryObj<typeof MkNowPlayingCover>;
