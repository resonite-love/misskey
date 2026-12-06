/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { channel } from 'node:diagnostics_channel';
import { afterEach, expect, test, vi } from 'vitest';
import { NowPlayingService } from '@/core/NowPlayingService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type { Config } from '@/config.js';
import type { MetaService } from '@/core/MetaService.js';

afterEach(() => { vi.restoreAllMocks(); });

test.skipIf(!process.env.LASTFM_SIMULATION_URL).each(['http429', 'api29'])('real HTTP %s emits metrics, pauses both paths and resumes after cooldown', async user => {
	const config = { lastFmApiKey: 'simulation-only-dummy', userAgent: 'MisskeyLastfmSimulation/1.0' } as Config;
	const http = new HttpRequestService(config);
	const getJson = vi.fn(async (provider: string) => {
		const target = new URL('2.0/' + new URL(provider).search, process.env.LASTFM_SIMULATION_URL);
		return http.getJson(target.href);
	});
	const service = new NowPlayingService(config, { getJson } as unknown as HttpRequestService,
		{ fetch: async () => ({ lastFmApiKey: null }) } as unknown as MetaService);
	const events: unknown[] = [];
	const listener = (event: unknown) => { events.push(event); };
	channel('misskey.lastfm.request').subscribe(listener);
	try {
		expect(await service.getTrack(user)).toBeNull();
		expect(events).toEqual([{ statusCode: user === 'http429' ? 429 : 200, apiErrorCode: user === 'api29' ? 29 : 0, durationMs: expect.any(Number) }]);
		expect(await service.getTrack('waiting')).toBeNull();
		expect(await service.getTrackInfo('Artist', 'Song')).toBeNull();
		expect(getJson).toHaveBeenCalledTimes(1);
		const resumedAt = Date.now() + 60_001;
		vi.spyOn(Date, 'now').mockReturnValue(resumedAt);
		expect(await service.getTrack('recovered')).toMatchObject({ title: 'Simulation song' });
		expect(getJson).toHaveBeenCalledTimes(2);
		expect(events).toHaveLength(2);
		expect(JSON.stringify(events)).not.toMatch(/simulation-only-dummy|http:|api_key/);
	} finally { channel('misskey.lastfm.request').unsubscribe(listener); }
});
