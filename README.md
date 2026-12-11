# yomawari

Situational awareness for EVE Online pilots, in the browser.

- **Map**: the star map around you, drawn from in-game coordinates, with sovereignty, standings, recent kills and activity.
- **Local**: copy your local channel's member list, press one button, and see who is around, who hunts, who is prey, and which pilots fly together as a gang.
- **Travel watch**: plan a route and get warned, with sound, about gangs and intel reports near it before you take the next gate.
- **Hunting grounds**: find quiet systems where explorers and miners have been caught recently.

A small tray agent on your PC reads the game's chat and game logs and sends them to the server, so your location and intel channels stay up to date without copy and paste.

> Status: design phase. See [docs/](docs/).

## Layout

| Path | What |
|---|---|
| `apps/web` | React UI |
| `apps/server` | Node.js + TypeScript server |
| `agent` | Rust tray agent |
| `packages/shared` | Types and small dependency-free helpers shared by the UI and the server |
| `docs` | Architecture, domain model, decisions (ADR), coding rules |

## Development

Install [mise](https://mise.jdx.dev/), then:

```sh
mise install   # Node.js and Yarn, pinned in mise.toml
yarn install
yarn check     # lint, format, types, file rules, tests, build
```

`yarn workspace @yomawari/server dev` starts the API on port 3000. `yarn workspace @yomawari/web dev` starts the UI and proxies `/api` to it.

`yarn workspace @yomawari/server sde:import` refreshes the universe file (`data/universe.json`, the map for the server and the web) from CCP's static data export; commit the changed file. The server loads this file at startup; set `UNIVERSE_PATH` to load another one.

`yarn e2e` starts both and runs the browser tests with screenshots (`yarn e2e:update` refreshes them; first run `yarn workspace @yomawari/web playwright install chromium`).

EVE Online and all related materials are trademarks of CCP hf. This project is not affiliated with CCP.

The star map data comes from CCP's static data export and is used under the [EVE Developer License](https://developers.eveonline.com/license-agreement). © 2014 CCP hf. All rights reserved. "EVE", "EVE Online", "CCP", and all related logos and images are trademarks or registered trademarks of CCP hf.
