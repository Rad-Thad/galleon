# 0028: The Decky panel bundles no LGPL code

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M3-01 (acceptance line 1). No owner question: it keeps rail 8 as written rather than changing it, and ships nothing new to the AppImage.
- Settles: how the Decky companion (`decky/`) is built and which `@decky` packages it uses.

## Context

M3-01 asks for a Decky Loader plugin with pinned `@decky` packages and their licences recorded. Decky's usual kit is three packages:

- `@decky/ui` (LGPL-2.1): Decky's React components and Steam's internals, typed. Its own build template treats it as external: the loader supplies it on the page as `window.DFL`.
- `@decky/api` (LGPL-2.1): a small wrapper a plugin **bundles**. At import it takes the loader interface the loader puts on `window` and re-exports its methods (`call`, `callable`, `toaster` and the rest).
- `@decky/rollup` (BSD-3-Clause): the build template. It bundles `@decky/api` and brings its own Rollup, TypeScript and plugins.

Rail 8 allows runtime dependencies only under MIT, BSD, ISC, Apache-2.0 or MPL-2.0. The plugin zip is something Galleon ships, so `@decky/api` inside it would put LGPL code in a Galleon release, and changing that is the licence question CLAUDE.md asks the owner first ([ADR 0016](0016-electrons-own-media-library.md) is the one time it was asked).

The panel's own needs are small: draw a few rows and a button, and call two backend methods. The backend has to be Python, because Steam's browser, where the panel runs, cannot open the core socket (a Unix socket).

## Decision

1. **Nothing third-party is bundled.** The panel reads React (`window.SP_REACT`, Steam's) and Decky's components (`window.DFL`, the loader's) from the page. JSX is compiled with the classic transform against that React, so no `react/jsx-runtime` is pulled in. `ownCodeOnly` in `decky/vite.config.ts` fails the build if any module from `node_modules` would be in the bundle, and `decky/plugin.test.ts` checks the built file.
2. **`@decky/ui` is pinned as a root `devDependency`, for types only.** It is LGPL-2.1, recorded in DEPENDENCIES.md, and never ships.
3. **`@decky/api` is not used.** `decky/src/loader.ts` connects to the loader interface itself, asking for the newest interface version first and an older one when refused, and uses only `call`. A loader that is missing or refuses every version leaves the panel drawing "did not answer" rather than throwing.
4. **`@decky/rollup` is not used.** The repository's own Vite (already pinned) builds the panel; `npm run decky` (`scripts/decky-package.mjs`) builds it and packs the zip Decky installs from a URL.
5. **The backend (`decky/main.py`) is standard-library Python and runs as the player** (`flags` empty in plugin.json, so not root). That is also the only user the core socket answers ([ADR 0006](0006-core-socket-peer-check.md)).

## Consequences

- The plugin zip holds only Galleon's MIT code and its licence.
- The loader interface's property name is the loader's own and says it is internal. If a loader release renames or reshapes it, the panel says Galleon did not answer, Galleon itself carries on (the launcher never depends on the plugin), and `loader.ts` is the one file to change. The acceptance session is where a real loader first runs the panel.
- The bundle carries all four of Galleon's catalogues, since the panel's strings live there with everything else's (rail 5). It is a few hundred kilobytes, loaded once when Quick Access first opens the plugin.
- If the owner would rather use Decky's kit as published, the change is a rail 8 exception for `@decky/api` in the plugin zip, asked first like ADR 0016.
