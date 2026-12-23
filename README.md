# Intel Deck

See recent kills and intel reports on a map of New Eden. Intel Deck follows your EVE Online pilot and can sound a warning when someone reports a hostile nearby.

[Open Intel Map](https://intel.evetool.space/map) · [Explore Intel Deck](https://intel.evetool.space/) · [Development setup](#development)

![Intel Deck showing the star map and nearby reports with sample data](packages/web/src/presentation/pages/deck-preview.png)

## Start flying

1. Open Intel Map and log in with EVE Online. Press `/` to find a system or select a report to see the fight on the map.
2. To see your intel channels, enable chat logging in EVE. In Chrome or Edge, open **Settings**, choose your EVE chat log folder and select your channels.
3. For audible warnings, enable sound. Your location comes from your Local log or, if it cannot be read, from EVE’s location API with your permission, which can be up to 5 minutes behind.

**Cloud** runs in your browser with no installation. **Local** runs the server on your PC and opens the map directly. The [Windows installer](packaging/windows/README.md) is still a prototype.

Your browser reads chat logs locally. It sends candidate names to the server for identification. Chat messages stay on your device. The channel names you select are saved on the server as settings.

## Development

The repository and package names still use `yomawari`. The [web UI](packages/web) and [API server](packages/server) share [domain models and wire contracts](packages/shared). See the [architecture](docs/architecture.md) and [project milestones](https://github.com/4moda/yomawari/milestones).

Install [mise](https://mise.jdx.dev/), then run `mise install` and `yarn install`.

### EVE SSO login

1. Register an application at [EVE Developers](https://developers.eveonline.com/) with callback URL `http://localhost:5173/api/auth/callback`.
2. Enable all the scopes below. If a scope is missing, login fails with `invalid_scope`.

   | Scope | Used for |
   |---|---|
   | `esi-location.read_location.v1` | your position on the map |
   | `esi-characters.read_contacts.v1` | standings from your contacts |
   | `esi-corporations.read_contacts.v1` | standings from your corporation's contacts |
   | `esi-alliances.read_contacts.v1` | standings from your alliance's contacts |
   | `esi-ui.write_waypoint.v1` | set destination and add waypoints in the game |
   | `esi-ui.open_window.v1` | open the information window in the game |
   | `esi-location.read_online.v1` | whether your character is in the game |
   | `esi-search.search_structures.v1` | finding Ansiblex gates (Settings → General → Sync from ESI) |
   | `esi-universe.read_structures.v1` | reading Ansiblex gates (Settings → General → Sync from ESI) |

3. Copy `packages/server/.env.example` to `packages/server/.env` and set the client ID and secret. Never commit this file. Log in again after adding scopes.

### Run and test

Run these commands in separate terminals, then open [localhost:5173](http://localhost:5173).

```sh
yarn workspace @yomawari/server dev
yarn workspace @yomawari/web dev
```

The web server proxies API requests to port 3000 on this PC. Use `dev:cloud` in place of `dev` for the web UI to preview the landing page.

- `yarn check` runs static checks, tests and builds.
- Install Chromium once with `yarn workspace @yomawari/web playwright install chromium`. Run `yarn e2e` for the local UI and `yarn e2e:cloud` for the cloud UI. Both use a fake SSO provider.
- `yarn workspace @yomawari/server sde:import` refreshes `data/universe.json` from CCP’s static data export. Commit the updated file. Set `UNIVERSE_PATH` to load another file on the server.

### Migrating an existing checkout

If you used the old `apps/*` layout, copy your ignored `apps/server/.env` to `packages/server/.env` only if the destination is missing. Keep the original, leave `var/yomawari.sqlite` and `data/` in place, and restart your local server. Update private worktree hooks to prefer the new path, fall back to the old path and never overwrite an existing file.

## Licence and credits

No open-source licence is granted. You may read the code but need permission to reuse it.

EVE Online and all related materials are trademarks of CCP hf. This project is not affiliated with CCP.

The star map data comes from CCP's static data export and the [ship icons](packages/web/src/assets/ship-brackets/README.md) from the EVE Online client. They are used under the [EVE Developer License](https://developers.eveonline.com/license-agreement). © 2014 CCP hf. All rights reserved. "EVE", "EVE Online", "CCP", and all related logos and images are trademarks or registered trademarks of CCP hf.
