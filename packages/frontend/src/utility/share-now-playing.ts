/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { NowPlayingTrack } from '@/utility/now-playing.js';
import * as os from '@/os.js';

export async function shareNowPlaying(track: NowPlayingTrack): Promise<void> {
	await os.post({ initialText: track.url, initialFiles: [] });
}
