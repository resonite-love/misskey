<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<header :class="[$style.root, { [$style.withMusic]: track && !prefer.r.musicStatusIconOnly.value }]">
	<div v-if="mock" :class="$style.name">
		<MkUserName :user="note.user"/>
	</div>
	<MkA v-else v-user-preview="userPreview ?? note.user.id" :class="$style.name" :to="userPage(note.user)" @keydown.tab.stop>
		<MkUserName :user="note.user"/>
	</MkA>
	<div v-if="note.user.isBot" :class="$style.isBot">bot</div>
	<MkNowPlaying v-if="track" :class="[$style.music, { [$style.musicIconOnly]: prefer.r.musicStatusIconOnly.value }]" :track="track" :iconOnly="prefer.r.musicStatusIconOnly.value"/>
	<div v-else :class="$style.username"><MkAcct :user="note.user"/></div>
	<div v-if="note.user.badgeRoles" :class="$style.badgeRoles">
		<img v-for="(role, i) in note.user.badgeRoles" :key="i" v-tooltip="role.name" :class="$style.badgeRole" :src="role.iconUrl!"/>
	</div>
	<div :class="$style.info">
		<div v-if="mock">
			<MkTime :time="note.createdAt" colored/>
		</div>
		<a v-else-if="externalNoteUrl" :href="noteUrl">
			<MkTime :time="note.createdAt" colored/>
		</a>
		<MkA v-else :to="noteUrl ?? notePage(note)">
			<MkTime :time="note.createdAt" colored/>
		</MkA>
		<span v-if="note.visibility !== 'public'" style="margin-left: 0.5em;" :title="i18n.ts._visibility[note.visibility]">
			<i v-if="note.visibility === 'home'" class="ti ti-home"></i>
			<i v-else-if="note.visibility === 'followers'" class="ti ti-lock"></i>
			<i v-else-if="note.visibility === 'specified'" ref="specified" class="ti ti-mail"></i>
		</span>
		<span v-if="note.localOnly" style="margin-left: 0.5em;" :title="i18n.ts._visibility['disableFederation']"><i class="ti ti-rocket-off"></i></span>
		<span v-else-if="note.noRelay" :class="$style.noRelay" :title="i18n.ts._visibility.noRelay" role="img" :aria-label="i18n.ts._visibility.noRelay"><i class="ti ti-route-off" aria-hidden="true"></i></span>
		<span v-if="note.channel" style="margin-left: 0.5em;" :title="note.channel.name"><i class="ti ti-device-tv"></i></span>
	</div>
</header>
</template>

<script lang="ts" setup>
import { inject } from 'vue';
import * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { DI } from '@/di.js';
import MkNowPlaying from '@/components/MkNowPlaying.vue';
import { useNowPlaying } from '@/composables/use-now-playing.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	note: Pick<Misskey.entities.Note, 'id' | 'createdAt' | 'visibility' | 'localOnly' | 'noRelay'> & {
		user: Pick<Misskey.entities.UserLite, 'name' | 'username' | 'host'> & Partial<Pick<Misskey.entities.UserLite, 'id' | 'emojis' | 'isBot' | 'badgeRoles' | 'hasMusicStatus'>>;
		channel?: { name: string } | null;
	};
	noteUrl?: string;
	externalNoteUrl?: boolean;
	userPreview?: string;
}>();

const mock = inject(DI.mock, false);
const track = useNowPlaying(() => mock || !prefer.r.showMusicStatusInNoteHeader.value ? null : props.note.user);
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: baseline;
	white-space: nowrap;
}

.name {
	flex-shrink: 1;
	display: block;
	margin: 0 .5em 0 0;
	padding: 0;
	overflow: hidden;
	font-size: 1em;
	font-weight: bold;
	text-decoration: none;
	text-overflow: ellipsis;

	&:hover {
		text-decoration: underline;
	}
}

.isBot {
	flex-shrink: 0;
	align-self: center;
	margin: 0 .5em 0 0;
	padding: 1px 6px;
	font-size: 80%;
	border: solid 0.5px var(--MI_THEME-divider);
	border-radius: 3px;
}

.withMusic > .name {
	min-width: min(4em, 25%);
	max-width: 35%;
}

.music {
	flex: 1 1 0;
	min-width: 0;
	max-width: max-content;
	margin-right: 0.5em;
}

.username {
	flex-shrink: 9999999;
	margin: 0 .5em 0 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.musicIconOnly {
	flex: 0 0 auto;
}

.noRelay {
	margin-inline-start: .5em;
}

.info {
	flex-shrink: 0;
	margin-left: auto;
	font-size: 0.9em;
}

.badgeRoles {
	margin: 0 .5em 0 0;
}

.badgeRole {
	height: 1.3em;
	vertical-align: -20%;

	& + .badgeRole {
		margin-left: 0.2em;
	}
}
</style>
