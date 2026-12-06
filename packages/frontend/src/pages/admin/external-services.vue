<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 700px; --MI_SPACER-min: 16px; --MI_SPACER-max: 32px;">
		<SearchMarker path="/admin/external-services" :label="i18n.ts.externalServices" :keywords="['external', 'services', 'thirdparty']" icon="ti ti-link">
			<div class="_gaps_m">
				<SearchMarker v-slot="slotProps" :keywords="['lastfm', 'music', 'nowPlaying']">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #label><SearchLabel>{{ i18n.ts._nowPlaying.lastFmIntegration }}</SearchLabel></template>
						<div class="_gaps_m">
							<MkInfo>{{ i18n.ts._nowPlaying.apiKeyDescription }}</MkInfo>
							<p>{{ lastFmApiKeyConfigured ? i18n.ts._nowPlaying.keyConfigured : i18n.ts._nowPlaying.keyNotConfigured }}</p>
							<MkInput v-model="lastFmApiKey" type="password" :max="128" autocomplete="new-password">
								<template #prefix><i class="ti ti-key"></i></template>
								<template #label>{{ i18n.ts._nowPlaying.apiKey }}</template>
							</MkInput>
							<MkButton primary :disabled="!lastFmApiKey.trim()" @click="saveLastFm">{{ i18n.ts.save }}</MkButton>
							<MkButton danger :disabled="!lastFmApiKeyConfigured" @click="clearLastFm">{{ i18n.ts._nowPlaying.clearApiKey }}</MkButton>
						</div>
					</MkFolder>
				</SearchMarker>
				<SearchMarker v-slot="slotProps">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #label><SearchLabel>Google Analytics</SearchLabel><span class="_beta">{{ i18n.ts.beta }}</span></template>

						<div class="_gaps_m">
							<SearchMarker>
								<MkInput v-model="googleAnalyticsMeasurementId">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>Measurement ID</SearchLabel></template>
								</MkInput>
							</SearchMarker>

							<MkButton primary @click="save_googleAnalytics">Save</MkButton>
						</div>
					</MkFolder>
				</SearchMarker>

				<SearchMarker v-slot="slotProps">
					<MkFolder :defaultOpen="slotProps.isParentOfTarget">
						<template #label><SearchLabel>DeepL Translation</SearchLabel></template>

						<div class="_gaps_m">
							<SearchMarker>
								<MkInput v-model="deeplAuthKey">
									<template #prefix><i class="ti ti-key"></i></template>
									<template #label><SearchLabel>Auth Key</SearchLabel></template>
								</MkInput>
							</SearchMarker>

							<SearchMarker>
								<MkSwitch v-model="deeplIsPro">
									<template #label><SearchLabel>Pro account</SearchLabel></template>
								</MkSwitch>
							</SearchMarker>

							<MkButton primary @click="save_deepl">Save</MkButton>
						</div>
					</MkFolder>
				</SearchMarker>
			</div>
		</SearchMarker>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { ref, computed } from 'vue';
import MkInput from '@/components/MkInput.vue';
import MkButton from '@/components/MkButton.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchInstance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';

const meta = await misskeyApi('admin/meta');
const lastFmApiKey = ref('');
const lastFmApiKeyConfigured = ref(meta.lastFmApiKeyConfigured);

async function saveLastFm() {
	await os.apiWithDialog('admin/update-meta', { lastFmApiKey: lastFmApiKey.value.trim() });
	lastFmApiKey.value = '';
	lastFmApiKeyConfigured.value = (await misskeyApi('admin/meta')).lastFmApiKeyConfigured;
}

async function clearLastFm() {
	await os.apiWithDialog('admin/update-meta', { lastFmApiKey: null });
	lastFmApiKey.value = '';
	lastFmApiKeyConfigured.value = (await misskeyApi('admin/meta')).lastFmApiKeyConfigured;
}

const deeplAuthKey = ref(meta.deeplAuthKey ?? '');
const deeplIsPro = ref(meta.deeplIsPro);
const googleAnalyticsMeasurementId = ref(meta.googleAnalyticsMeasurementId ?? '');

function save_deepl() {
	os.apiWithDialog('admin/update-meta', {
		deeplAuthKey: deeplAuthKey.value,
		deeplIsPro: deeplIsPro.value,
	}).then(() => {
		fetchInstance(true);
	});
}

function save_googleAnalytics() {
	os.apiWithDialog('admin/update-meta', {
		googleAnalyticsMeasurementId: googleAnalyticsMeasurementId.value,
	}).then(() => {
		fetchInstance(true);
	});
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.externalServices,
	icon: 'ti ti-link',
}));
</script>
