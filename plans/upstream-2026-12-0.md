# Upstream 2026.12.0 integration

Release: `2026.12.0-resonite-love.0`. Merge the official [`2026.12.0` tag](https://github.com/misskey-dev/misskey/releases/tag/2026.12.0) into the current fork master, retaining custom features.

Conflict resolutions retain placement-channel pin management and validated actor visibility, read-only Drive access, notification badges, scheduled-post success handling, and filtered/deduplicated pagination. Upstream pagination generation guards and manual retry after rate limits are preserved. Upstream tests now supply the fork's additional channel dependencies and exercise its transactional pin writer. The upstream modal lifecycle replaces the equivalent older local cleanup.

The root version uses the fork suffix; the public SDK retains the upstream SDK version. The npm publishing workflow is limited to the official repository; fork tags use the existing Docker publication workflow.

## Validation

- PASS: dependency installation with Node 26.13.1 and pnpm 12.24.0, backend source typecheck, API/SDK regeneration (no public schema changes), focused API/Vue review, changed-file lint and SPDX.
- PASS: both fork and upstream paginator regression suites (18 tests); imported backend unit coverage (176 tests per fork after adapting fixtures). G additionally passes 31 game tests and Redis notification adapter tests.
- BASELINE: the optional full frontend suite fails the unchanged home-page fixture's missing music preference mock on both forks; G additionally retains the two previously documented raw-template/non-null-assertion fixture failures. Remaining frontend tests pass. Full frontend/test typechecking has existing diagnostics outside this integration. Production builds and migration checks are recorded separately before deployment.
- Upstream-only translations: the shipping helper flags seven non-Japanese locale files because it has no upstream-merge exemption. Six exactly match the upstream tag; en-US also preserves the fork's pre-existing `morse` key. No translations were manually written or changed.
- The only imported migration is the upstream `TruncateUserEmojis1796020350111`. It deduplicates and caps over-limit profile emoji caches at 128; its down method cannot reconstruct removed cache entries. Existing migration files are unchanged. Fresh full production backups are retained privately before application; restored databases are used for rehearsal. RESP2 remains the default Redis protocol.

## Release artifacts and recovery

Private local evidence: `C:/Users/neo/.codex/tmp/releases/20261212-upstream`. Remote snapshots: `/home/neo/misskey/backups/20261212-upstream`. Preserve each previous Web image and G's previous game worker image. Only replace application services; keep databases, Redis, peer proxies, uploads, configuration and payment settings. Verify health and runtime version after each switch. An application rollback can retain the upstream emoji-cache migration; do not run a destructive database restore during normal rollback.

Changelog candidate: Update to Misskey 2026.12.0 while retaining fork features.
