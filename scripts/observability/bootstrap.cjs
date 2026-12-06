/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

if (process.env.MISSKEY_OBSERVABILITY_ENABLED === '1') {
	try {
		// Reuse the optional, independently installed OTel agent and its dependency versions.
		const { createRequire } = require('node:module');
		const loadAgent = createRequire('/opt/misskey-otel/package.json');
		loadAgent('./agent.cjs').start();
		const { metrics } = loadAgent('@opentelemetry/api');
		require('./lastfm-metrics.cjs').registerLastfmMetrics(metrics.getMeter('misskey.observability'));
	} catch (error) {
		// Preserve startup even if the optional agent is absent or its exporter cannot start.
		process.stderr.write(`[misskey-observability] disabled at startup (${error?.name || 'Error'})\n`);
	}
}
