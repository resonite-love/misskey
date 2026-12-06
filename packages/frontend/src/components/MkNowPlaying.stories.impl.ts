/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkNowPlaying from './MkNowPlaying.vue';

export const Default = {
	render(args) {
		return {
			components: { MkNowPlaying },
			setup() { return { args }; },
			template: '<div style="width: 280px; container-type: inline-size"><MkNowPlaying v-bind="args"/></div>',
		};
	},
	args: {
		track: {
			title: '真夜中のプラネタリウムと、まだ名前のない朝 (Acoustic Session)',
			artist: 'Hoshino Lumen & The Quiet Orbit Ensemble',
			url: 'https://musicbrainz.org/',
		},
	},
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkNowPlaying>;

export const Profile = {
	...Default,
	args: { ...Default.args, detailed: true },
} satisfies StoryObj<typeof MkNowPlaying>;

export const IconOnly = {
	...Default,
	args: { ...Default.args, iconOnly: true },
} satisfies StoryObj<typeof MkNowPlaying>;

export const ProfileWithCover = {
	...Profile,
	args: {
		...Profile.args,
		track: { ...Default.args.track, album: 'INERTIA', imageUrl: 'https://lastfm-img.freetls.fastly.net/i/u/300x300/79657aa7ad49ec272061d8fac82b2643.png' },
	},
} satisfies StoryObj<typeof MkNowPlaying>;
