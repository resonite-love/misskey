/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const http = require('node:http');

http.createServer((request, response) => {
	const url = new URL(request.url, 'http://fixture.invalid');
	if (request.method !== 'GET' || !['/2.0', '/2.0/'].includes(url.pathname)) {
		response.writeHead(501, { 'Content-Type': 'application/json' });
		return response.end(JSON.stringify({ error: 'Not modeled by this fixture' }));
	}
	const user = url.searchParams.get('user');
	response.writeHead(user === 'http429' ? 429 : 200, { 'Content-Type': 'application/json' });
	if (user === 'http429' || user === 'api29') return response.end(JSON.stringify({ error: 29, message: 'Rate limit exceeded' }));
	if (url.searchParams.get('method') !== 'user.getRecentTracks') return response.end(JSON.stringify({ error: 3, message: 'Invalid Method' }));
	response.end(JSON.stringify({ recenttracks: { track: [{ name: 'Simulation song', artist: { '#text': 'Fixture artist' }, '@attr': { nowplaying: 'true' } }] } }));
}).listen(process.env.PORT || 4500);
