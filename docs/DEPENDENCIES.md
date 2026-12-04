# Dependencies

Every dependency added to the fork, pinned exactly, with its licence and the reason it is worth having (CLAUDE.md, rail 8). RomMix's own dependencies at the fork point are in `package-lock.json` and are not repeated here. The licence and dependency guard (M0-20) holds runtime additions to this file.

## Runtime

Shipped inside the AppImage. `node scripts/agent/licence-guard.mjs` (a step in CI's x64 leg) fails a pull request that adds a runtime dependency without a row here, pins it with a range, or gives a licence outside MIT, BSD, ISC, Apache-2.0 and MPL-2.0; it also refuses such a licence anywhere in the production tree, and mpv or libmpv carried by any package in it (mpv is the device's own program, [ADR 0010](decisions/0010-steam-deck-tv-and-watch.md); CI's `AppImage contents` step refuses it in the image too). None has been added since the fork.

| Name | Version | Licence | Why |
| ---- | ------- | ------- | --- |

## CI only

Third-party actions, pinned by commit; none of them ships inside the AppImage.

| Name                                | Version                                             | Licence | Why                                                                                                                |
| ----------------------------------- | --------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `crazy-max/ghaction-github-labeler` | v6.0.0 (`548a7c3603594ec17c819e1239f281a3b801ab4d`) | MIT     | Syncs `.github/labels.yml` to the repository's labels without deleting any (`.github/workflows/labels.yml`, M0-16) |
