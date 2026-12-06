<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<a
	ref="anchor"
	:href="safeUrl"
	:class="[$style.root, { [$style.detailed]: detailed, [$style.iconOnly]: iconOnly && !detailed }]"
	:title="detailed ? `${track.title} / ${track.artist}` : undefined"
	:aria-label="i18n.tsx._nowPlaying.trackLabel({ title: track.title, artist: track.artist })"
	:aria-describedby="tooltipVisible ? tooltipId : undefined"
	target="_blank"
	rel="noopener noreferrer"
	@click.stop="closeDetails"
	@focus="onFocus"
	@blur="closeDetails"
	@keydown.esc.prevent.stop="closeDetails"
	@keydown.stop
>
	<MkNowPlayingCover v-if="detailed" :imageUrl="track.imageUrl"/>
	<i v-else class="ti ti-music" :class="$style.icon" aria-hidden="true"></i>
	<span v-if="detailed" :class="$style.details">
		<span :class="$style.label">{{ i18n.ts._nowPlaying.playing }}</span>
		<span :class="$style.title">{{ track.title }}</span>
		<span :class="$style.artist">{{ track.artist }}</span>
	</span>
	<span v-else-if="!iconOnly" :class="$style.inlineTitle">{{ track.title }}</span>
	<i v-if="detailed" class="ti ti-external-link" :class="$style.external" aria-hidden="true"></i>
</a>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { Ref } from 'vue';
import { i18n } from '@/i18n.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import { useTooltip } from '@/composables/use-tooltip.js';
import * as os from '@/os.js';

const props = defineProps<{
	track: NowPlayingTrack;
	detailed?: boolean;
	iconOnly?: boolean;
}>();

const anchor = useTemplateRef('anchor');
const tooltipId = useId();
const currentTooltip = shallowRef<{ showing: Ref<boolean> } | null>(null);
const tooltipVisible = computed(() => currentTooltip.value?.showing.value ?? false);

function closeDetails(): void {
	if (currentTooltip.value) currentTooltip.value.showing.value = false;
}

function showDetails(showing: Ref<boolean>): void {
	if (props.detailed || !anchor.value) return;
	closeDetails();
	currentTooltip.value = { showing };
	const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkNowPlayingTooltip.vue')), {
		id: tooltipId,
		showing,
		track: props.track,
		anchorElement: anchor.value,
	}, { closed: () => dispose() });
}

function onFocus(event: FocusEvent): void {
	if ((event.currentTarget as HTMLElement).matches(':focus-visible')) showDetails(ref(true));
}

useTooltip(anchor, showDetails);
watch([
	() => props.track.title,
	() => props.track.artist,
	() => props.track.album,
	() => props.track.imageUrl,
	() => props.track.url,
], closeDetails);
onBeforeUnmount(closeDetails);

const safeUrl = computed(() => {
	try {
		const url = new URL(props.track.url);
		return url.protocol === 'https:' ? url.href : undefined;
	} catch {
		return undefined;
	}
});
</script>

<style lang="scss" module>
.root {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	min-width: 0;
	max-width: 100%;
	padding: 2px 7px;
	box-sizing: border-box;
	border: 1px solid color(from var(--MI_THEME-accent) srgb r g b / 0.3);
	border-radius: var(--MI-radius);
	background: color(from var(--MI_THEME-accent) srgb r g b / 0.07);
	color: var(--MI_THEME-accent);
	font-size: 0.85em;
	line-height: 1.25;
	text-decoration: none;
	vertical-align: middle;

	&:hover {
		background: color(from var(--MI_THEME-accent) srgb r g b / 0.14);
		text-decoration: none;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.icon, .external {
	flex-shrink: 0;
}

.iconOnly {
	flex-shrink: 0;
}

.inlineTitle {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.detailed {
	display: flex;
	width: 100%;
	gap: 12px;
	min-height: 56px;
	padding: 10px 14px;
	font-size: 0.9em;

	> .icon {
		font-size: 1.4em;
	}
}

.details {
	display: flex;
	flex: 1;
	align-items: baseline;
	gap: 10px;
	min-width: 0;
	color: var(--MI_THEME-fg);
}

.label {
	flex-shrink: 0;
	font-size: 0.85em;
	opacity: 0.7;
}

.title, .artist {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.title {
	flex: 1;
	font-weight: bold;
}

.artist {
	flex: 0 1 30%;
	opacity: 0.7;
}

@container (max-width: 500px) {
	.details {
		flex-direction: column;
		align-items: stretch;
		gap: 3px;
	}

	.title {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.artist {
		flex: auto;
	}
}
</style>
