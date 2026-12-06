/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { channel } = require('node:diagnostics_channel');
const { registerLastfmMetrics } = require('./lastfm-metrics.cjs');

test('counts actual requests, HTTP 429 and API 29, with no provider identifiers', () => {
	const points = [];
	const meter = {
		createCounter: name => ({ add: (value, attributes = {}) => points.push({ name, value, attributes }) }),
		createHistogram: name => ({ record: (value, attributes = {}) => points.push({ name, value, attributes }) }),
	};
	const stop = registerLastfmMetrics(meter);
	try {
		assert.equal(points.filter(p => p.name === 'misskey.lastfm.rate_limits' && p.value === 0).length, 2);
		for (const [statusCode, apiErrorCode] of [[200, 0], [429, 0], [200, 29], [503, 0], [0, 0]]) {
			channel('misskey.lastfm.request').publish({ statusCode, apiErrorCode, durationMs: 12, url: 'private-secret', username: 'private-user' });
		}
		assert.equal(points.filter(p => p.name === 'misskey.lastfm.requests').reduce((sum, p) => sum + p.value, 0), 5);
		assert.equal(points.filter(p => p.name === 'misskey.lastfm.rate_limits').reduce((sum, p) => sum + p.value, 0), 2);
		assert.equal(points.filter(p => p.name === 'misskey.lastfm.failures').reduce((sum, p) => sum + p.value, 0), 4);
		assert.equal(JSON.stringify(points).includes('private'), false);
		const count = points.length;
		for (const value of [null, {}, { statusCode: 200, apiErrorCode: 0, durationMs: NaN }, { statusCode: 999, apiErrorCode: 0, durationMs: 1 }]) channel('misskey.lastfm.request').publish(value);
		assert.equal(points.length, count);
	} finally { stop(); }
});

test('a failed metric backend cannot interrupt playback publication', () => {
	let failing = false;
	const instrument = { add: () => { if (failing) throw new Error('unavailable'); }, record() {} };
	const stop = registerLastfmMetrics({ createCounter: () => instrument, createHistogram: () => instrument });
	failing = true;
	try { assert.doesNotThrow(() => channel('misskey.lastfm.request').publish({ statusCode: 429, apiErrorCode: 0, durationMs: 10 })); } finally { stop(); }
});
