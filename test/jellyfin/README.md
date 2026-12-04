# Docker Jellyfin

A disposable Jellyfin for the Watch client's real-server suite (M9-09), at
the version `schema/` describes. Nothing persists between runs.

```sh
npm run test:jellyfin
```

`run.mjs` is that command. By hand:

```sh
node test/jellyfin/make-media.mjs
docker compose -f test/jellyfin/compose.yml up -d --wait
node test/jellyfin/provision.mjs
node --import ./scripts/test-resolve.mjs --experimental-transform-types --test test/jellyfin/*.real.ts
docker compose -f test/jellyfin/compose.yml down
```

- `compose.yml`: Jellyfin pinned by digest (a multi-architecture index),
  configuration and cache on tmpfs, published on loopback only.
- `make-media.mjs`: a generated test pattern with a tone, made by the ffmpeg
  inside the pinned image, as one movie and as each episode of one show; the
  Live TV tuner (`src/main/jellyfin/fixtures/tuner.m3u`) and the guide
  (`fixtures/guide.xml`), the guide timed around now from `GUIDE` in
  `lib.mjs`. All of it under `media/` (git-ignored). The clip is generated
  here, so it is ours and in the public domain, and nothing but the image is
  fetched.
- `provision.mjs`: the startup wizard with one account, a Movies and a Shows
  library with no metadata fetched from anywhere, the M3U tuner and the XMLTV
  guide, then waits for the scan and the guide.
- `watch.real.ts`: sign-in by name and by Quick Connect (approved through the
  API as the player would in Jellyfin), sign-out revoking the token, the
  libraries, Live TV now and next, and the playback reports read back
  through Continue watching, the watched mark and Next up.

The suite runs within the guide's first programme, which `run.mjs` makes
just before the server reads it. CI runs it on x64 when `src/main/jellyfin/`
or `test/jellyfin/` changes (the `changes` step in `release.yml`).
