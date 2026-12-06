/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type NowPlayingTrack = {
	title: string;
	artist: string;
	url: string;
	album?: string | null;
	imageUrl?: string | null;
};
