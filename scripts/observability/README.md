# Last.fm metrics

Playback consumers poll every five seconds. Live playback is cached for four seconds, slightly shorter than the UI interval to avoid systematically skipping alternate polls. Permanent song-card metadata keeps its existing 24-hour cache. HTTP 429 and Last.fm JSON error 29 trigger a 60-second per-key cooldown, including jobs already queued for playback or card metadata.

The backend publishes numeric request outcomes to the Node diagnostics channel `misskey.lastfm.request`. It never publishes credentials, provider URLs, Last.fm account names, song metadata, or raw errors. Calls served from cache or skipped during cooldown do not increment upstream request counters.

For the existing optional agent mounted at `/opt/misskey-otel`, use `--require /misskey/scripts/observability/bootstrap.cjs` in place of its original bootstrap in `NODE_OPTIONS`. Keep the agent's existing instrumentation hook import and environment settings. The wrapper uses its `misskey.observability` meter so the agent's existing sanitized exporter accepts these instruments; the only attribute is the bounded `http.response.status_code`.

- `misskey.lastfm.requests`: actual provider calls.
- `misskey.lastfm.rate_limits`: HTTP 429 or HTTP 200 with Last.fm error 29. Zero-valued series are initialized for both HTTP statuses at startup.
- `misskey.lastfm.failures`: network/HTTP/API errors, including rate limits.
- `misskey.lastfm.duration`: provider response/exception latency in milliseconds, excluding queue wait.

In SigNoz, graph the increase or rate of `misskey.lastfm.rate_limits`, grouped by `service.name` and `http.response.status_code`. Status 429 identifies HTTP throttling; status 200 identifies Last.fm error 29. Compare with the rate of `misskey.lastfm.requests`. Metric export remains on the agent's existing 15-second schedule, independently of playback's five-second UI refresh. Instrumentation works with trace sampling disabled and fails without interrupting playback if telemetry is unavailable.

Checks: `node --test scripts/observability/lastfm-metrics.test.cjs`, backend `test/unit/NowPlayingService.ts`, and frontend `test/unit/now-playing.test.ts`. The optional local Postman simulation under `postman/simulations/lastfm` documents HTTP 429 and JSON error 29 failure cases without contacting Last.fm or sending real API keys.
