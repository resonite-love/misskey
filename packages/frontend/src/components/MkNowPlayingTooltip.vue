<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkTooltip :showing="showing" :anchorElement="anchorElement" :maxWidth="360" @closed="emit('closed')">
	<div :id="id" role="tooltip" :class="$style.root">
		<MkNowPlayingCover :imageUrl="track.imageUrl" :size="72"/>
		<div :class="$style.details">
			<div :class="$style.label">{{ i18n.ts._nowPlaying.playing }}</div>
			<div :class="$style.title">{{ track.title }}</div>
			<div>{{ track.artist }}</div>
			<div v-if="track.album" :class="$style.album"><i class="ti ti-disc" aria-hidden="true"></i> {{ track.album }}</div>
		</div>
	</div>
</MkTooltip>
</template>

<script lang="ts" setup>
import MkTooltip from '@/components/MkTooltip.vue';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import { i18n } from '@/i18n.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

defineProps<{ id: string; track: NowPlayingTrack; showing: boolean; anchorElement: HTMLElement }>();
const emit = defineEmits<{ (event: 'closed'): void }>();
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 12px;
	max-width: min(312px, calc(100vw - 48px));
	text-align: left;
	white-space: normal;
	overflow-wrap: anywhere;
}
.details { flex: 1; min-width: 0; line-height: 1.5; }
.label { color: var(--MI_THEME-accent); font-size: 0.85em; }
.title { font-weight: bold; font-size: 1.1em; }
.album { margin-top: 4px; opacity: 0.7; font-size: 0.9em; }
</style>
