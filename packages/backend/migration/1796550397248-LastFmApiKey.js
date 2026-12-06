/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class LastFmApiKey1796550397248 {
	name = 'LastFmApiKey1796550397248';
	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" ADD "lastFmApiKey" character varying(128)');
	}
	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "lastFmApiKey"');
	}
}
