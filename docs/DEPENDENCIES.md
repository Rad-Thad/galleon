# Dependencies

Every dependency added to the fork, pinned exactly, with its licence and the reason it is worth having (CLAUDE.md, rail 8). RomMix's own dependencies at the fork point are in `package-lock.json` and are not repeated here. The licence and dependency guard (M0-20) holds runtime additions to this file.

## Runtime

Shipped inside the AppImage. `node scripts/agent/licence-guard.mjs` (a step in CI's x64 leg) fails a pull request that adds a runtime dependency without a row here, pins it with a range, or gives a licence outside MIT, BSD, ISC, Apache-2.0 and MPL-2.0; it also refuses such a licence anywhere in the production tree, and mpv or libmpv carried by any package in it (mpv is the device's own program, [ADR 0010](decisions/0010-steam-deck-tv-and-watch.md); CI's `AppImage contents` step refuses it in the image too). None has been added since the fork.

| Name | Version | Licence | Why |
| ---- | ------- | ------- | --- |

## The Decky panel (`decky/`)

The plugin is Galleon's own code under MIT (`decky/LICENSE`), packed by `npm run decky` and built in CI's x64 leg. Its zip holds no third-party code: React and Decky's components are the ones already on Steam's page, read from `window`, and `ownCodeOnly` in `decky/vite.config.ts` fails the build if anything from `node_modules` would be bundled ([ADR 0028](decisions/0028-decky-panel-without-bundled-lgpl.md)).

| Name        | Version | Licence  | Why                                                                                                                                                                                |
| ----------- | ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@decky/ui` | 5.0.4   | LGPL-2.1 | Types only, a root `devDependency`: the panel is typechecked against Decky's components, which Decky Loader supplies at runtime as `window.DFL`. Never bundled, so it never ships. |

Not used, on purpose: `@decky/api` (LGPL-2.1), a wrapper around the loader interface that a plugin bundles, so `decky/src/loader.ts` connects to the loader directly; and `@decky/rollup` (BSD-3-Clause), whose build bundles `@decky/api` and whose own dependencies would be a second build toolchain beside the Vite the repository already has.

## CI only

Third-party actions, pinned by commit; none of them ships inside the AppImage.

| Name                                | Version                                             | Licence | Why                                                                                                                |
| ----------------------------------- | --------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `crazy-max/ghaction-github-labeler` | v7.0.0 (`092cfbf23c7572d3b5d55be3d667ede3df412e52`) | MIT     | Syncs `.github/labels.yml` to the repository's labels without deleting any (`.github/workflows/labels.yml`, M0-16) |
