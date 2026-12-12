# Upstream 2026.12.0 integration

Release: `2026.12.0-resonite-love.0`. Merge the official [`2026.12.0` tag](https://github.com/misskey-dev/misskey/releases/tag/2026.12.0) into the current fork master, retaining custom features.

Conflict resolutions retain placement-channel pin management and validated actor visibility, read-only Drive access, notification badges, scheduled-post success handling, and filtered/deduplicated pagination. Upstream pagination generation guards and manual retry after rate limits are preserved. Upstream tests now supply the fork's additional channel dependencies and exercise its transactional pin writer. The upstream modal lifecycle replaces the equivalent older local cleanup.

The root version uses the fork suffix; the public SDK retains the upstream SDK version. The npm publishing workflow is limited to the official repository; fork tags use the existing Docker publication workflow.

## Validation

- PASS: dependency installation with Node 26.13.1 and pnpm 12.24.0, backend source typecheck, API/SDK regeneration (no public schema changes), focused API/Vue review, changed-file lint and SPDX.
- PASS: both fork and upstream paginator regression suites (18 tests); imported backend unit coverage (176 tests per fork after adapting fixtures). G additionally passes 31 game tests and Redis notification adapter tests.
- BASELINE: the optional full frontend suite fails the unchanged home-page fixture's missing music preference mock on both forks; G additionally retains the two previously documented raw-template/non-null-assertion fixture failures. Remaining frontend tests pass. Full frontend typechecking retains diagnostics in unchanged fork code. The optional backend test-project typecheck also reports fixture/dependency diagnostics (including Smithy mock type incompatibilities); these were not all verified against the old lockfile. Backend production source typechecking passes. Production builds and migration checks are recorded separately before deployment.
- Upstream-only translations: the shipping helper flags seven non-Japanese locale files because it has no upstream-merge exemption. Six exactly match the upstream tag; en-US also preserves the fork's pre-existing `morse` key. No translations were manually written or changed.
- The only imported migration is the upstream `TruncateUserEmojis1796020350111`. It deduplicates and caps over-limit profile emoji caches at 128; its down method cannot reconstruct removed cache entries. Existing migration files are unchanged. Fresh full production backups are retained privately before application; restored databases are used for rehearsal. RESP2 remains the default Redis protocol.

## Release artifacts and recovery

Private local evidence: `C:/Users/neo/.codex/tmp/releases/20261212-upstream`. Remote snapshots: `/home/neo/misskey/backups/20261212-upstream`. Preserve each previous Web image and G's previous game worker image. Only replace application services; keep databases, Redis, peer proxies, uploads, configuration and payment settings. Verify health and runtime version after each switch. An application rollback can retain the upstream emoji-cache migration; do not run a destructive database restore during normal rollback.

Changelog candidate: Update to Misskey 2026.12.0 while retaining fork features.

## Production rollout, 2026-12-12 JST

The [AI Nevi maintenance notice](https://misskey.grid-space.io/notes/auo2a8fntdek214r) was posted and verified in Chrome as `@kokoa` before deployment. R was updated first, followed by G Web and its separate game worker. G admission was paused with zero active paid games and restored afterward. Current stakes, reward rates, application credentials and all other game policy fields were preserved; no participation fee was charged for verification.

Released source: `f0b5c2f2cf43771b0285583f87408894768b5578`. Runtime image: `codex-misskey-upstream:2026.12.0-resonite-love.0`. The root package and compiled metadata both report `2026.12.0-resonite-love.0`. Local and transferred images have identical filesystem layers and runtime configuration; old Docker's extra unset/false defaults were normalized for comparison. Both public sites render, loopback HTTP returns 200, all updated containers are healthy and restart counts are zero. Existing database, Redis and peer-proxy container identities remain unchanged. Only application images and explicit telemetry version values in Compose changed.

The production migration preserved the user count and a hash of every non-emoji-cache user field before/after (204608 rows). Both databases had zero over-limit emoji caches, so this imported migration required no cache truncation. Full PostgreSQL backups (4,068,736,818 bytes) were saved and fully decoded before switching.

PASS: all restored user rows retain their count and non-cache field hash after migration. A separate restore of the complete production schema reports only the previously documented PGroonga index DROP/CREATE pair, with zero new DDL. Full-data restore reached index creation but was stopped to preserve local disk space; a complete data-plus-index restore was not verified. No index was rebuilt on production. Temporary rehearsal containers and volumes were removed afterward.

The repository's Docker workflow is active but GitHub rejected dispatch with "Actions has been disabled for this repository". The second configured GitHub account lacks the needed admin permission. Repository access/security settings were not changed. The verified local Docker build was deployed and published as a release asset with its SHA-256 checksum; existing GHCR tags were not updated. Archive: `2026.12.0-resonite-love.0.docker.tar.gz`, 629,264,795 bytes, SHA-256 `8752eeeb44ca7c45aeec698c783abb0c82270975fcab0b94ebc2ec7a8d75b4d0`. GitHub's uploaded asset digest matches.

Published release: https://github.com/resonite-love/misskey/releases/tag/2026.12.0-resonite-love.0

Rollback: restore only the prior application image references from the private Compose snapshot, retain any intentional later configuration changes, and recreate the affected application services. Previous images are retained as `upstream-rollback-<site>-web:20261212` and G additionally has `upstream-rollback-g-bubble-worker:20261212`. The imported migration need not be reverted for application rollback. The legacy December 6 rollback tags were retained at their original image IDs.
