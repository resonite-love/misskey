/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class NowPlaying1796549424410 {
	name = 'NowPlaying1796549424410';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "user" ADD "lastFmUsername" character varying(50)');
		await queryRunner.query('ALTER TABLE "user" ADD "showNowPlaying" boolean NOT NULL DEFAULT false');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "user" DROP COLUMN "showNowPlaying"');
		await queryRunner.query('ALTER TABLE "user" DROP COLUMN "lastFmUsername"');
	}
}
