# Windows local installer prototype

This is a private, unsigned Windows x64 build, not yet a release. On a development machine with
the repo's mise tools and lockfile dependencies, run `pwsh -File packaging/windows/build.ps1`.
The normal output is `dist/yomawari-windows-x64-unsigned.exe`; the build refuses to reuse a staging
directory. Remove the generated `dist/windows-payload` before building again.

The installer bundles the official Node 26.14.0 Windows x64 runtime, the local server, and the
compiled web app. Setup uses [NSIS 3.13](https://nsis.sourceforge.io/Download) in non-admin
mode. The script pins the official [Node SHA-256 list](https://nodejs.org/dist/v26.14.0/SHASUMS256.txt)
and [NSIS release checksums](https://nsis-dev.github.io/release-data/versions.json). Installed
payloads include Node's license, the server's third-party notices, and the web app's
`web/licenses.txt`. There is no Node/Yarn/Git requirement on the user's PATH.

Open **yomawari** from Start. Keep its console open; Ctrl+C stops the app. It serves the UI,
API, and WebSocket on the same loopback origin, `http://127.0.0.1:43100`. Use Chrome or Edge
for the existing log-folder picker and Feed Picture-in-Picture. If the default browser lacks
these APIs, open the printed URL in Chrome or Edge. This is a new browser origin compared to
the developer server, so select the EVE log folder again there. Electron isn't needed for the
prototype and would require revisiting SSO session and browser feature compatibility.

For EVE sign-in, register a client using `http://127.0.0.1:43100/api/auth/callback` as its
callback and enter the client ID and secret in `%LOCALAPPDATA%\yomawari\local.env`
after the first launch. Use the scopes configured by the app. Restart yomawari after changing
this file. No credentials are included in the installer.

Quit yomawari before running Setup again or uninstalling from Windows Settings. In-place
update and uninstall check the installed runtime is not in use, and leave the separate app data directory alone.
The installed Feed cache shares that directory, not the developer-server cache. Run only one live
Feed collector per machine to avoid competing for the upstream request allowance. No background service,
autostart, public distribution, or automatic updates are configured.

`-IsolatedSmoke` creates `dist/yomawari-windows-x64-smoke.exe` without a registry entry or Start menu shortcut. Run this candidate with
`/S /D=<absolute disposable install path>` (the `/D` argument must be last). For automated
checks, invoke the installed `node.exe launch.mjs --smoke <absolute disposable data path> <43xx or 43xxx>`
from the payload directory. This uses placeholder credentials for synthetic sessions; do not invoke EVE sign-in. Feed collection and browser launching are disabled.
Do not treat this as verification on a clean PC or as a signed release.

## Continuous integration

The separate Windows installer workflow runs on pull requests and pushes to `main`. It compiles
the usual unsigned Setup and an isolated test Setup from the same staging directory. It does not
upload either installer, publish releases, or deploy anything.

To run both builds and the smoke check locally from a clean staging directory:

```powershell
pwsh -File packaging/windows/build.ps1 -IncludeSmoke
pwsh -File packaging/windows/smoke.ps1
```

The smoke check uses an isolated install and profile, with no Node/Yarn/Git on PATH and no EVE sign-in
or Feed collection. It checks health, the served HTML/JavaScript and map data, and then verifies that
uninstall preserves the test settings and database. It does not automate Start-menu or browser UI
interactions.
