/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkLastFmTrackCard from './MkLastFmTrackCard.vue';

export const Default = {
	render(args) {
		return { components: { MkLastFmTrackCard }, setup() { return { args }; }, template: '<div style="width: 320px"><MkLastFmTrackCard v-bind="args"/></div>' };
	},
	args: {
		url: 'https://www.last.fm/music/King+Gnu/_/GO+GHOST',
		initialTrack: { title: 'GO GHOST', artist: 'King Gnu', album: 'Go Ghost', url: 'https://www.last.fm/music/King%20Gnu/_/GO%20GHOST', imageUrl: 'https://lastfm-img.freetls.fastly.net/i/u/300x300/f7849dd32fd0cb2cbf8a1f67e8ab91f3.png' },
	},
	parameters: { layout: 'centered' },
} satisfies StoryObj<typeof MkLastFmTrackCard>;
