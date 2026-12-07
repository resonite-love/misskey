/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Fastify from 'fastify';
import { afterEach, expect, test } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { Config } from '@/config.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import type { MiAccessToken } from '@/models/AccessToken.js';
import type { MiMeta, UsersRepository, UserProfilesRepository, SigninsRepository, UserIpsRepository } from '@/models/_.js';
import type { RoleService } from '@/core/RoleService.js';
import type { RoleEntityService } from '@/core/entities/RoleEntityService.js';
import type { IdService } from '@/core/IdService.js';
import type { GridspaceModerationService } from '@/core/gridspace/GridspaceModerationService.js';
import type { TelemetryService } from '@/core/telemetry/TelemetryService.js';
import { ApiCallService } from '@/server/api/ApiCallService.js';
import type { AuthenticateService } from '@/server/api/AuthenticateService.js';
import type { RateLimiterService } from '@/server/api/RateLimiterService.js';
import type { ApiLoggerService } from '@/server/api/ApiLoggerService.js';
import ShowUser, { meta, paramDef } from './show-user.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	await Promise.all(cleanup.splice(0).map(close => close()));
});

function fixture() {
	const viewer = { id: 'moderator', host: null, isSuspended: false } as MiLocalUser;
	const target = { id: 'target', host: 'r.example', username: 'alice' } as MiUser;
	const users = mockDeep<UsersRepository>(); users.findOneBy.mockResolvedValue(target); users.findOneByOrFail.mockResolvedValue(viewer);
	const profiles = mockDeep<UserProfilesRepository>(); profiles.findOneBy.mockResolvedValue({ email: null, emailVerified: false } as never);
	const signins = mockDeep<SigninsRepository>(); signins.findBy.mockResolvedValue([]);
	const roles = mockDeep<RoleService>();
	roles.getUserRoles.mockResolvedValue([{ isModerator: true }] as never);
	roles.getUserAssigns.mockResolvedValue([]);
	roles.getUserPolicies.mockResolvedValue({ canPublicNote: true } as never);
	roles.isAdministrator.mockResolvedValue(false);
	roles.isModerator.mockResolvedValue(true);
	const roleEntities = mockDeep<RoleEntityService>(); roleEntities.packMany.mockResolvedValue([]);
	const moderation = mockDeep<GridspaceModerationService>(); moderation.remoteEmail.mockResolvedValue({ email: 'alice@example.test', emailVerified: true });
	const endpoint = new ShowUser(users, profiles, signins, roles, roleEntities, mockDeep<IdService>(), moderation);
	const authenticate = mockDeep<AuthenticateService>(); authenticate.authenticate.mockResolvedValue([viewer, null]);
	const telemetry = mockDeep<TelemetryService>(); telemetry.startSpan.mockImplementation((_name, fn) => fn());
	const calls = new ApiCallService({ rootUserId: 'root', enableIpLogging: false } as MiMeta, {} as Config, mockDeep<UserIpsRepository>(),
		authenticate, mockDeep<RateLimiterService>(), roles, mockDeep<ApiLoggerService>(), telemetry);
	const app = Fastify();
	app.post<{ Body: Record<string, unknown>; Querystring: Record<string, unknown> }>('/api/admin/show-user', (req, reply) => calls.handleRequest({ name: 'admin/show-user', meta, params: paramDef, exec: endpoint.exec }, req, reply));
	cleanup.push(async () => { calls.dispose(); await app.close(); });
	const request = () => app.inject({ method: 'POST', url: '/api/admin/show-user', payload: { userId: 'target' } });
	return { request, viewer, target, users, profiles, roles, authenticate, moderation };
}

test('admin/show-user returns the peer email to a moderator', async () => {
	const f = fixture(); const response = await f.request();
	expect(response.statusCode).toBe(200);
	expect(response.json()).toMatchObject({ email: 'alice@example.test', emailVerified: true });
	expect(f.moderation.remoteEmail).toHaveBeenCalledWith(f.target, f.viewer);
});

test('admin/show-user preserves local email and verification status', async () => {
	const f = fixture(); f.users.findOneBy.mockResolvedValue({ ...f.target, host: null });
	f.profiles.findOneBy.mockResolvedValue({ email: 'local@example.test', emailVerified: false } as never);
	f.moderation.remoteEmail.mockResolvedValue(null);
	const response = await f.request();
	expect(response.statusCode).toBe(200);
	expect(response.json()).toMatchObject({ email: 'local@example.test', emailVerified: false });
});

test('an unavailable peer leaves the rest of the moderation response usable', async () => {
	const f = fixture(); f.moderation.remoteEmail.mockResolvedValue(null);
	const response = await f.request();
	expect(response.statusCode).toBe(200);
	expect(response.json()).toMatchObject({ email: null, emailVerified: false, signins: [] });
});

test.each(['anonymous', 'ordinary', 'unscoped'] as const)('admin/show-user rejects %s access before retrieving email', async kind => {
	const f = fixture();
	if (kind === 'anonymous') f.authenticate.authenticate.mockResolvedValue([null, null]);
	if (kind === 'ordinary') f.roles.getUserRoles.mockResolvedValue([]);
	if (kind === 'unscoped') f.authenticate.authenticate.mockResolvedValue([f.viewer, { permission: [] } as unknown as MiAccessToken]);
	const response = await f.request();
	expect(response.statusCode).toBe(kind === 'anonymous' ? 401 : 403);
	expect(response.json().error.code).toBe(kind === 'anonymous' ? 'CREDENTIAL_REQUIRED' : kind === 'ordinary' ? 'ROLE_PERMISSION_DENIED' : 'PERMISSION_DENIED');
	expect(f.users.findOneBy).not.toHaveBeenCalled();
	expect(f.moderation.remoteEmail).not.toHaveBeenCalled();
});

test('existing administrator protection runs before the remote lookup', async () => {
	const f = fixture(); f.roles.isAdministrator.mockImplementation(async user => (typeof user === 'string' ? user : user?.id) === f.target.id);
	expect((await f.request()).statusCode).toBe(500);
	expect(f.moderation.remoteEmail).not.toHaveBeenCalled();
});
