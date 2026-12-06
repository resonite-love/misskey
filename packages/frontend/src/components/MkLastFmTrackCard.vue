<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<a v-if="track" :class="$style.root" :href="track.url" target="_blank" rel="nofollow noopener noreferrer" :aria-label="i18n.tsx._nowPlaying.openTrack({ title: track.title })" data-testid="lastfm-track-card" @click.stop @keydown.stop>
	<MkNowPlayingCover :imageUrl="prefer.s.dataSaver.urlPreviewThumbnail ? null : track.imageUrl" :size="72"/>
	<div :class="$style.body">
		<div :class="$style.brand"><i class="ti ti-brand-lastfm" aria-hidden="true"></i> {{ i18n.ts._nowPlaying.lastFm }}</div>
		<div :class="$style.title" :title="track.title">{{ track.title }}</div>
		<div :class="$style.artist" :title="track.artist">{{ track.artist }}</div>
		<div v-if="track.album" :class="$style.album" :title="track.album">{{ track.album }}</div>
	</div>
	<i class="ti ti-external-link" :class="$style.external" aria-hidden="true"></i>
</a>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import { parseLastFmTrackUrl, getLastFmTrackInfo } from '@/utility/lastfm-track.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{ url: string; initialTrack?: NowPlayingTrack }>();
const parsed = computed(() => parseLastFmTrackUrl(props.url));
const resolved = shallowRef<NowPlayingTrack | null>(props.initialTrack ?? null);
const track = computed(() => resolved.value ?? parsed.value);
let generation = 0;
onBeforeUnmount(() => { generation++; });
onMounted(() => {
	watch(() => [props.url, props.initialTrack], async () => {
		const current = ++generation;
		resolved.value = props.initialTrack ?? null;
		if (!parsed.value || props.initialTrack) return;
		const result = await getLastFmTrackInfo(parsed.value);
		if (generation === current) resolved.value = result;
	}, { immediate: true });
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 14px;
	max-width: 100%;
	padding: 14px;
	box-sizing: border-box;
	border: 1px solid var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	text-decoration: none;
	&:hover { background: var(--MI_THEME-buttonHoverBg); text-decoration: none; }
}
.body { flex: 1; min-width: 0; }
.brand { margin-bottom: 4px; color: var(--MI_THEME-accent); font-size: 0.75em; }
.title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-weight: bold; line-height: 1.4; overflow-wrap: anywhere; }
.artist, .album { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.artist { margin-top: 2px; font-size: 0.9em; }
.album { margin-top: 3px; font-size: 0.8em; opacity: 0.65; }
.external { flex-shrink: 0; opacity: 0.6; }
</style>
