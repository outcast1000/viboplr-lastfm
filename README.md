# Vibo Last.fm Plugin

Scrobbling and Now Playing on Last.fm for [Vibo](https://github.com/outcast1000/viboplr).

Plugin id: `lastfm`. Runs in Vibo's worker runtime.

## Scrobbling only (since 2.0.0)

Since 2026-12-01 Last.fm refuses every API *read* (artist/album/track/tag/chart/user
getters, searches) with `403 {"error":33,"message":"Pro Required …"}` unless the
owner of the API key has a Pro subscription. Writes still work. So the plugin only
writes: `track.scrobble`, `track.updateNowPlaying`, and `auth.getSession` for
sign-in. Version 2.0.0 removed every feature that read Last.fm (information types,
radio, Play the Full Album, auto-continue, Cmd+K search, the Plays Now Playing item,
the Home shelf, the assistant's `recent_scrobbles` / `top_charts`) and the ones the
Community plugin replaces (love sync, loved-tracks and history imports).

Error 33 is reported in words ("Last.fm now requires a Pro subscription for this")
wherever it surfaces, never as an empty error.

## What it contributes

- **Scrobbler.** Scrobbles plays and sends Now Playing. It gets its row in
  Settings → Playback → Scrobbling like any scrobbler; that row is its on/off, and
  the `ScrobbleReport` each play returns is its status line there.
- **Account** (`contributes.account`, `api.account.set`): who is connected, for the
  app's Accounts list, with Connect / Disconnect. The username comes from the
  session; nothing is read from Last.fm.
- **Settings panel**: connect / disconnect, the profile link.
- **Assistant tool** `account_status`: connected or not, the username and the
  profile URL, answered from the stored session. The instructions tell an
  assistant to read the user's Last.fm data on last.fm in a browser and to import
  it with the app's own `import_likes` / `import_plays`.

## Built in, and released here

This plugin is **bundled with Vibo** and on by default, so scrobbling to Last.fm
works out of the box. Its source lives here, not in the app repo.

- The app ships a **pinned copy of a release from this repo**, files unchanged:
  `src-tauri/plugins/lastfm/` holds the release's `manifest.json`, `index.js` and
  `signature.sig`, recorded in `scripts/bundled-plugins.lock.json` (version +
  sha256 of each file) and refreshed by `node scripts/sync-bundled-plugins.mjs lastfm`
  in the app repo. **Never edit that copy** — change it here and release. The
  app's `src/__tests__/bundledPlugins.test.ts` fails on any byte that differs
  from the release, or a signature that doesn't verify.
- The manifest carries `updateUrl`, so the bundled copy is checked for updates.
  Installing one puts the new version in the user's plugins folder, which takes
  precedence over the bundled copy by id. Sign-in and settings are keyed by the
  id, so they carry over.
- Each Vibo release should pick up the latest release from here (re-run the sync
  script), so a fresh install starts current.

## Credentials

The Last.fm API key and secret are **not in this repo**. Vibo bakes them in at
build time and hands them over through `api.env.get("LASTFM_API_KEY")` /
`api.env.get("LASTFM_API_SECRET")` (permissions `env:LASTFM_API_KEY` /
`env:LASTFM_API_SECRET`). For local development, run Vibo with both set in the
environment.

## Develop & Release

For every release: edit `index.js` / `manifest.json`, bump `version`, and add a
`## vX.Y.Z` section to `CHANGELOG.md` — `scripts/bump.sh <patch|minor|major|X.Y.Z>`
does the last two. Then commit and push a tag:

```bash
git tag vX.Y.Z && git push origin main vX.Y.Z
```

The Release workflow runs the tests, checks the manifest version matches the tag,
signs the files with the Vibo plugin-signing key (`TAURI_SIGNING_PRIVATE_KEY`
secret; a release without it fails), and publishes `lastfm.zip` + `update.json`.
Don't run `gh release create` by hand — CI is the only publisher.

The update endpoint is
`https://github.com/outcast1000/viboplr-lastfm/releases/latest/download/update.json`.

## Tests

```bash
node --test     # or: npm test
```

Zero-dependency: loads the real `index.js` in a sandbox and drives `activate()`
through a mocked `api` (no network). CI runs it, and a release won't publish
unless it passes.
