<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" data-testid="mkw-nowPlaying">
	<template #icon><i class="ti ti-music" aria-hidden="true"></i></template>
	<template #header>{{ i18n.ts._widgets.nowPlaying }}</template>
	<template #func="{ buttonStyleClass }">
		<button class="_button" :class="buttonStyleClass" :aria-label="i18n.ts.reload" :disabled="fetching" @click="refresh">
			<i class="ti ti-refresh" aria-hidden="true"></i>
		</button>
	</template>
	<div :class="$style.root">
		<MkLoading v-if="fetching && !loaded"/>
		<p v-else-if="failed" :class="$style.message" role="status">{{ i18n.ts._nowPlaying.fetchFailed }}</p>
		<p v-else-if="items.length === 0" :class="$style.message">{{ i18n.ts._nowPlaying.nobodyPlaying }}</p>
		<ul v-else :class="$style.list">
			<li v-for="item in items" :key="item.user.id" :class="$style.item">
				<MkAvatar :user="item.user" :class="$style.avatar" link preview nowPlaying/>
				<div :class="$style.body">
					<div :class="$style.heading">
						<MkA :to="userPage(item.user)" :class="$style.name"><MkUserName :user="item.user"/></MkA>
						<button class="_button" :class="$style.share" :aria-label="i18n.tsx._nowPlaying.shareTrack({ title: item.track.title })" :title="i18n.ts.share" :disabled="sharingUserId !== null" @click="share(item.user.id, item.track)">
							<i :class="sharingUserId === item.user.id ? 'ti ti-loader' : 'ti ti-share'" aria-hidden="true"></i>
						</button>
					</div>
					<MkNowPlaying :track="item.track" :class="$style.song"/>
					<span :class="$style.artist" :title="item.track.artist">{{ item.track.artist }}</span>
				</div>
				<MkNowPlayingCover :imageUrl="item.track.imageUrl" :size="44"/>
			</li>
		</ul>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { onScopeDispose, ref, shallowRef } from 'vue';
import type { UsersListeningResponse } from 'misskey-js/entities.js';
import { useInterval } from '@@/js/use-interval.js';
import { useWidgetPropsManager } from './widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkNowPlaying from '@/components/MkNowPlaying.vue';
import MkNowPlayingCover from '@/components/MkNowPlayingCover.vue';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { userPage } from '@@/js/user.js';
import { shareNowPlaying } from '@/utility/share-now-playing.js';
import type { NowPlayingTrack } from '@/utility/now-playing.js';

const name = 'nowPlaying';
const widgetPropsDef = {
	showHeader: { type: 'boolean', label: i18n.ts._widgetOptions.showHeader, default: true },
} satisfies FormWithDefault;
type WidgetProps = GetFormResultType<typeof widgetPropsDef>;
const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();
const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

const items = shallowRef<UsersListeningResponse>([]);
const fetching = ref(false);
const loaded = ref(false);
const failed = ref(false);
const sharingUserId = ref<string | null>(null);
let disposed = false;
onScopeDispose(() => { disposed = true; });

async function share(userId: string, track: NowPlayingTrack): Promise<void> {
	if (sharingUserId.value !== null) return;
	sharingUserId.value = userId;
	try {
		await shareNowPlaying(track);
	} finally {
		sharingUserId.value = null;
	}
}

async function refresh(): Promise<void> {
	if (fetching.value) return;
	fetching.value = true;
	try {
		const result = await misskeyApi('users/listening', { limit: 10 }, undefined, AbortSignal.timeout(8000));
		if (disposed) return;
		items.value = result;
		failed.value = false;
	} catch {
		items.value = [];
		failed.value = true;
	} finally {
		loaded.value = true;
		fetching.value = false;
	}
}

useInterval(refresh, 30_000, { immediate: true, afterMounted: true });
defineExpose<WidgetComponentExpose>({ name, configure, id: props.widget?.id ?? null });
</script>

<style lang="scss" module>
.root {
	container-type: inline-size;
}
.list {
	margin: 0;
	padding: 0;
	list-style: none;
}
.item {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 14px 16px;
	& + & { border-top: 1px solid var(--MI_THEME-divider); }
}
.avatar {
	flex-shrink: 0;
	width: 36px;
	height: 36px;
}
.body {
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: flex-start;
	gap: 4px;
	min-width: 0;
}
.name, .artist {
	display: block;
	max-width: 100%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.name { font-size: 0.85em; font-weight: bold; }
.heading { display: flex; align-items: center; width: 100%; gap: 4px; }
.heading > .name { flex: 1; min-width: 0; }
.share {
	flex-shrink: 0;
	width: 24px;
	height: 24px;
	border-radius: 4px;
	color: var(--MI_THEME-fg);
	&:hover { background: var(--MI_THEME-buttonHoverBg); }
	&:disabled { opacity: 0.5; }
}
.artist { font-size: 0.8em; opacity: 0.7; }
.song { max-width: 100%; }
.message {
	margin: 0;
	padding: 24px 16px;
	font-size: 0.9em;
	text-align: center;
	opacity: 0.7;
}
</style>
