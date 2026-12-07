/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const moderationEmailPath = '/gridspace/v1/admin/user-email';
export type ModerationEmailRequest = { username: string; requesterIsAdministrator: boolean };
export type ModerationEmail = { email: string | null; emailVerified: boolean };

// The caller's role is asserted by the authenticated peer, never by a browser.
export const moderationEmailRequestSchema = {
	type: 'object', additionalProperties: false,
	properties: {
		username: { type: 'string', pattern: '^[a-zA-Z0-9_]{1,128}$' },
		requesterIsAdministrator: { type: 'boolean' },
	},
	required: ['username', 'requesterIsAdministrator'],
} as const;

export function parseModerationEmail(value: unknown): ModerationEmail | null {
	if (!value || typeof value !== 'object') return null;
	const email = 'email' in value ? value.email : undefined;
	const verified = 'emailVerified' in value ? value.emailVerified : undefined;
	if ((email !== null && (typeof email !== 'string' || email.length > 4096)) || typeof verified !== 'boolean') return null;
	return { email, emailVerified: verified };
}
