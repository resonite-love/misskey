/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

const { channel } = require('node:diagnostics_channel');

/** Called by the optional OTel bootstrap with its existing misskey.observability meter. */
function registerLastfmMetrics(meter) {
	const requests = meter.createCounter('misskey.lastfm.requests', { unit: '{request}' });
	const rateLimits = meter.createCounter('misskey.lastfm.rate_limits', { unit: '{error}' });
	const failures = meter.createCounter('misskey.lastfm.failures', { unit: '{error}' });
	const duration = meter.createHistogram('misskey.lastfm.duration', { unit: 'ms' });
	requests.add(0);
	failures.add(0);
	// Keep zero visible from startup, including when the provider has never throttled us.
	rateLimits.add(0, { 'http.response.status_code': 429 });
	rateLimits.add(0, { 'http.response.status_code': 200 });
	const listener = (value) => {
		try {
			if (!value || !Number.isInteger(value.statusCode) || (value.statusCode !== 0 && (value.statusCode < 100 || value.statusCode > 599)) ||
				!Number.isInteger(value.apiErrorCode) || value.apiErrorCode < 0 || value.apiErrorCode > 999 ||
				!Number.isFinite(value.durationMs) || value.durationMs < 0) return;
			const attrs = value.statusCode ? { 'http.response.status_code': value.statusCode } : {};
			requests.add(1, attrs);
			duration.record(value.durationMs, attrs);
			if (value.statusCode === 429 || value.apiErrorCode === 29) rateLimits.add(1, attrs);
			if (value.statusCode !== 200 || value.apiErrorCode !== 0) failures.add(1, attrs);
		} catch { /* Metrics must not interrupt playback or leak an upstream error. */ }
	};
	channel('misskey.lastfm.request').subscribe(listener);
	return () => channel('misskey.lastfm.request').unsubscribe(listener);
}

module.exports = { registerLastfmMetrics };
