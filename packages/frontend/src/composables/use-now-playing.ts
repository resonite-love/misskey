/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue';
import type { ShallowRef } from 'vue';
import type { User } from 'misskey-js/entities.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

type Entry = { count: number; track: ShallowRef<NowPlayingTrack | null>; checkedAt: number; requestedAt: number };
const entries = new Map<string, Entry>();
let interval: number | undefined;
let debounce: number | undefined;
let refreshing = false;

async function refresh(): Promise<void> {
	if (refreshing || window.document.hidden) return;
	refreshing = true;
	try {
		const stale = [...entries].filter(([, entry]) => Date.now() - entry.requestedAt >= 4000);
		for (let offset = 0; offset < stale.length; offset += 40) {
			const batch = stale.slice(offset, offset + 40);
			for (const [, entry] of batch) entry.requestedAt = Date.now();
			try {
				const result = await misskeyApi('users/now-playing', { userIds: batch.map(([id]) => id) }, undefined, AbortSignal.timeout(8000));
				for (const [id, entry] of batch) {
					if (entries.get(id) !== entry) continue;
					entry.track.value = result.find(item => item.userId === id)?.track ?? null;
					entry.checkedAt = Date.now();
				}
			} catch {
				for (const [, entry] of batch) {
					entry.track.value = null;
					entry.checkedAt = Date.now();
				}
			}
		}
	} finally {
		refreshing = false;
	}
}

function schedule(): void {
	if (debounce) window.clearTimeout(debounce);
	debounce = window.setTimeout(() => { debounce = undefined; void refresh(); }, 100);
	if (!interval) {
		interval = window.setInterval(() => {
			for (const entry of entries.values()) {
				if (Date.now() - entry.checkedAt > 15_000) entry.track.value = null;
			}
			void refresh();
		}, 5000);
		window.document.addEventListener('visibilitychange', onVisibilityChange);
	}
}

function onVisibilityChange(): void {
	if (!window.document.hidden) schedule();
}

export function useNowPlaying(getUser: () => (Pick<User, 'host'> & Partial<Pick<User, 'id' | 'hasMusicStatus'>>) | null | undefined): ShallowRef<NowPlayingTrack | null> {
	const activeId = shallowRef<string | null>(null);

	function release(): void {
		const entry = activeId.value ? entries.get(activeId.value) : null;
		if (entry && --entry.count === 0) entries.delete(activeId.value!);
		activeId.value = null;
		if (entries.size === 0) {
			window.clearInterval(interval);
			window.clearTimeout(debounce);
			interval = undefined;
			debounce = undefined;
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
		}
	}

	onMounted(() => {
		watch(() => {
			const user = getUser();
			return user?.hasMusicStatus ? user.id : null;
		}, id => {
			release();
			if (!id) return;
			const entry = entries.get(id) ?? { count: 0, track: shallowRef(null), checkedAt: 0, requestedAt: -Infinity };
			entry.count++;
			entries.set(id, entry);
			activeId.value = id;
			schedule();
		}, { immediate: true });
	});
	onScopeDispose(release);
	return computed(() => activeId.value ? entries.get(activeId.value)?.track.value ?? null : null);
}
