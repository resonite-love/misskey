# Last.fm production deployment

Deployed on 2026-12-06 (Asia/Tokyo), following the user's request to update both sites. The browser-posted [maintenance notice](https://misskey.grid-space.io/notes/aufbk9eehclp08yi) was verified as `@kokoa` before changing production.

| Site | Version | Runtime source |
| --- | --- | --- |
| Gridspace | `2026.11.1-grid-space.17` | `e8edda48322e3698646ede86da74b7d9f58f0754` |
| Resonite Love | `2026.11.1-resonite-love.9` | `f31edfc45cd0706296d80fb661a3fec9caed5dfb` |

The release includes [now-playing status and Last.fm cards](now-playing.md), adapted to the current shared note components and existing preview cards. It also retains the concurrently prepared timeline optimization (`28187c842b` on G and `5f0fe17100` on R). Release numbers were advanced after detecting an image-tag collision; image labels and filesystem layer identities were checked before rollout.

## Runtime verification

- PASS: both Web containers are healthy with zero restarts after startup; public metadata reports the versions above. HTML and health endpoints return HTTP 200.
- PASS: database, Redis and peer-proxy container identities are unchanged. Configuration file checksums are unchanged. Only the Web service was recreated, one site at a time, R then G.
- PASS: both new migrations are recorded on each production database. The existing Last.fm key was transferred from the debug database through encrypted SSH stdin, without printing or saving the key in release scripts or logs. Existing configured keys were preserved.
- PASS: the owner's local accounts (`@kokoa` on G and `@kokoa_` on R) use the requested `kokoa0429` Last.fm account and publish playback. Other accounts keep the default opt-out. Public user responses expose the availability flag but not the Last.fm account setting.
- PASS: live playback and artwork metadata are returned on both sites. Chrome shows the song beside note authors and in each profile. The G widget displays playback; its share button opens a URL-only composer with an artwork card and no attached upload. The verification composer was closed without posting.
- Playback discovery remains local to each server. Cross-server playback status and per-user playback mute are not implemented. Discovery also respects each user's existing exploration preference.

## Build and checks

- PASS: API/SDK regeneration on both current production bases; complete Linux production builds; backend source typechecking; changed-file lint, SPDX and Japanese-only locale safety.
- PASS: 104 backend tests per site, including playback APIs and the retained timeline changes. Frontend: 116 tests on R and 139 on G passed, including the music UI, URL cards, shared note components and composer regression cases.
- BASELINE: G has two existing `note-article` raw-template tests that fail when `new Function` encounters a TypeScript non-null assertion. Their templates and test are identical to the original production source.
- BASELINE: full frontend typechecking reports existing errors in unchanged code, including Catalyst image index arithmetic and misskey-js streaming type-only imports. No diagnostic is reported in the added music components, widget or composable.
- PASS: each production schema was restored into an isolated database with its matching PostgreSQL image. Both new migrations passed up/down/up. G has zero pending DDL; R retains only the existing PGroonga note-index DROP/CREATE pair, with no new pending DDL. No index rebuild was applied to production.

## Backups and disk space

Recovery artifacts are stored privately under `C:/Users/neo/AppData/Local/MisskeyDeployments/20261206-now-playing`, with access restricted to the local user and SYSTEM. Fresh PostgreSQL custom dumps are 103,681,911 bytes for G and 4,053,798,576 bytes for R; every compressed dump block was decoded successfully. Configuration archives, globals and schema dumps were saved and checksummed. This was a schema-only restore rehearsal, not a full data restore. Existing uploads and object storage were not modified.

Previous image references and Compose snapshots remain on each host in `/home/neo/misskey/backups/20261206-now-playing`. Rollback tags are `now-playing-rollback-g:20261206` and `now-playing-rollback-r:20261206`. After checking for later Compose changes, change only the Web image back to the previous image and run `docker compose up -d --no-deps --pull never --wait web`. The additive columns can remain for an application rollback.

The first archive import was stopped after temporary staging exhausted R's available disk space; the running service stayed healthy and temporary staging was released. Unused old application image tags were then removed after checking every container reference and excluding rollback-tagged images. Rollback images, databases, uploads and backups were retained. Final free space is approximately 17 GiB on G and 27 GiB on R. Transfer used a temporary loopback registry over SSH; the registry, tunnels and isolated validation databases were removed after verification.

Changelog candidate: Add Last.fm playback status, a listening widget and dedicated track-link cards.

