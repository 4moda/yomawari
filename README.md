# yomawari

Situational awareness for EVE Online pilots, in the browser.

- **Map**: the star map around you, drawn from in-game coordinates, with sovereignty, standings, recent kills and activity.
- **System search**: the magnifying glass on the map, or `/`.
- **System menu**: right-click (or long-press, or Shift+F10) a system to set your destination or a waypoint in the game, open its information window, copy its name or look it up.
- **Enemy alerts**: a sound and a card when a new enemy report appears a few jumps from your character, also while the tab is behind the game.
- **Travel watch** (planned): plan a route and get warned, with sound, about gangs and intel reports near it before you take the next gate.
- **Hunting grounds** (planned): find quiet systems where explorers and miners have been caught recently.

Choose your EVE chat log folder once, and the browser reads your intel channels and sends them to the server, without copy and paste. Your location comes from EVE SSO. Local chat logs are not read.

> Status: early development, built for personal use. It runs on your own PC. See [docs/](docs/) (mostly in Japanese) and the [GitHub milestones](https://github.com/4moda/yomawari/milestones).
>
> No open-source licence is granted: you may read the code, but not reuse it without permission.

## Layout

| Path | What |
|---|---|
| `packages/web` | React UI |
| `packages/server` | Node.js + TypeScript server |
| `packages/domain` | Shared domain model used by the UI and the server |
| `agent` | Rust tray agent (not yet; see docs/adr/0015; proposed: not built, ADR 0026) |
| `packages/shared` | Types and small dependency-free helpers shared by the UI and the server |
| `docs` | Architecture, domain model, decisions (ADR), coding rules |

## Development

Install [mise](https://mise.jdx.dev/), then:

```sh
mise install   # Node.js and Yarn, pinned in mise.toml
yarn install
yarn check     # lint, format, types, file rules, tests, build
```

`yarn workspace @yomawari/server dev` starts the API on port 3000, reachable from this PC only (set `YOMAWARI_HOST` to listen on another address). `yarn workspace @yomawari/web dev` starts the UI and proxies `/api` to it.

`yarn workspace @yomawari/server sde:import` refreshes the universe file (`data/universe.json`, the map for the server and the web) from CCP's static data export; commit the changed file. The server loads this file at startup; set `UNIVERSE_PATH` to load another one.

### EVE SSO login

EVE SSO is required to use the app, including in local development.

1. Create an application at [developers.eveonline.com](https://developers.eveonline.com/) with the callback URL `http://localhost:5173/api/auth/callback`.
2. Add all of these scopes to the application. The server asks for them at every login, and CCP refuses the login with `invalid_scope` if one is missing.

   | Scope | Used for |
   |---|---|
   | `esi-location.read_location.v1` | your position on the map |
   | `esi-characters.read_contacts.v1` | standings from your contacts |
   | `esi-corporations.read_contacts.v1` | standings from your corporation's contacts |
   | `esi-alliances.read_contacts.v1` | standings from your alliance's contacts |
   | `esi-ui.write_waypoint.v1` | set destination and add waypoints in the game |
   | `esi-ui.open_window.v1` | open the information window in the game |
   | `esi-location.read_online.v1` | whether your character is in the game |
   | `esi-search.search_structures.v1` | finding Ansiblex gates (planned, #48) |
   | `esi-universe.read_structures.v1` | reading Ansiblex gates (planned, #48) |

3. Copy `packages/server/.env.example` to `packages/server/.env` and fill in the client ID and secret.

A login keeps the scopes it was made with: log in again after the list grows.

### Migrating an existing checkout

When updating an existing checkout from the old `apps/*` layout to `packages/*`:

- After updating the intended checkout, copy the gitignored `apps/server/.env` to `packages/server/.env` only if `packages/server/.env` does not already exist.
- Preserve the old `apps/server/.env` (or backup) until all old checkouts are retired. Do not inspect or commit `.env` files or secrets.
- `var/yomawari.sqlite` and `data/` stay put and do not need to be moved.
- Restart any running local server manually if needed; updating does not restart it automatically.
- If you use private git hooks or worktree setup scripts that still reference old paths, update them to prefer the new source (`packages/server/.env`) and fall back to the legacy source (`apps/server/.env`), select the target path from the branch's tracked `packages/server/package.json` or `apps/server/package.json`, never overwrite an existing target, and skip if no source or tracked target exists.

`yarn e2e` runs the browser tests with a fake SSO provider and screenshots (`yarn e2e:update` refreshes them; first run `yarn workspace @yomawari/web playwright install chromium`).

EVE Online and all related materials are trademarks of CCP hf. This project is not affiliated with CCP.

The star map data comes from CCP's static data export and the [ship icons](packages/web/src/assets/ship-brackets/README.md) from the EVE Online client; they are used under the [EVE Developer License](https://developers.eveonline.com/license-agreement). © 2014 CCP hf. All rights reserved. "EVE", "EVE Online", "CCP", and all related logos and images are trademarks or registered trademarks of CCP hf.
