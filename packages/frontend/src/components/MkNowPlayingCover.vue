<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :class="$style.root" :style="{ '--music-cover-size': `${size}px` }" aria-hidden="true">
	<img v-if="source && !failed" :src="source" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="failed = true"/>
	<i v-else class="ti ti-music"></i>
</span>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';

const props = withDefaults(defineProps<{ imageUrl?: string | null; size?: number }>(), { size: 44 });
const failed = ref(false);
const source = computed(() => {
	if (!props.imageUrl) return null;
	try {
		const url = new URL(props.imageUrl);
		return url.protocol === 'https:' ? getProxiedImageUrl(url.href, 'preview', false, true) : null;
	} catch {
		return null;
	}
});
watch(source, () => { failed.value = false; });
</script>

<style lang="scss" module>
.root {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
	width: var(--music-cover-size);
	height: var(--music-cover-size);
	overflow: hidden;
	border-radius: 6px;
	background: color(from var(--MI_THEME-accent) srgb r g b / 0.1);
	color: var(--MI_THEME-accent);
	vertical-align: middle;
	> img { width: 100%; height: 100%; object-fit: cover; }
	> i { font-size: calc(var(--music-cover-size) * 0.45); }
}
</style>
