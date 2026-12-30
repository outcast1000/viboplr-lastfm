// Last.fm is a scrobbler only (2.0.0): since 2026-12-01 every API read is
// refused with error 33 unless the key's owner has Pro. These pin what is
// left — scrobble, Now Playing, sign-in, the account tool — and that nothing
// reads Last.fm any more.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPlugin } = require("./harness/sandbox.js");
const { makeMockApi, settle } = require("./harness/mock-api.js");

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
const SIGNED_IN = { sessionKey: "sk-test", username: "alice" };
const PRO = { error: 33, message: "Pro Required - The owner of this API key must have an active Pro subscription to call this method" };

function json(body, status) {
  return Promise.resolve({
    status: status || 200,
    headers: {},
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}

async function activated(opts) {
  const api = makeMockApi(opts);
  loadPlugin().activate(api);
  await settle();
  return api;
}

test("the manifest contributes only the scrobbler, the account, settings and account_status", () => {
  const c = manifest.contributes;
  assert.deepEqual(Object.keys(c).sort(), ["account", "assistant", "eventHooks", "settingsPanel"]);
  assert.deepEqual(c.eventHooks.sort(), ["track:scrobbled", "track:started"]);
  assert.deepEqual(c.assistant.tools.map((t) => t.name), ["account_status"]);
  // Only what scrobbling needs.
  assert.deepEqual(manifest.permissions.sort(), [
    "env:LASTFM_API_KEY", "env:LASTFM_API_SECRET", "network:ws.audioscrobbler.com", "playback:read", "system:open",
  ]);
  assert.deepEqual(Object.keys(manifest.permissionReasons).sort(), manifest.permissions.slice().sort());
});

test("the assistant instructions send Last.fm data to the browser, never to pluginId=lastfm info", () => {
  const text = manifest.contributes.assistant.instructions;
  assert.match(text, /browser/);
  assert.match(text, /\/library/);
  assert.match(text, /\/loved/);
  assert.match(text, /WITHOUT pluginId=lastfm/);
  assert.doesNotMatch(text, /optionally with pluginId=lastfm/);
});

test("activation registers no read features", async () => {
  const api = await activated({ session: SIGNED_IN });
  assert.deepEqual(api.handlers.info, {});
  assert.deepEqual(api.handlers.menuActions, {});
  assert.deepEqual(api.handlers.search, {});
  assert.deepEqual(api.handlers.shelves, {});
  assert.deepEqual(api.nowPlayingItems, []);
  assert.equal(api.handlers.autoContinue, undefined);
  assert.equal(api.handlers.likeChanged, null);
  assert.deepEqual(Object.keys(api.handlers.scheduler), []);
  assert.deepEqual(Object.keys(api.handlers.tools), ["account_status"]);
});

test("a signed-in start sends no request to Last.fm", async () => {
  const api = await activated({ session: SIGNED_IN });
  assert.deepEqual(api.fetchCalls, []);
});

test("it is a scrobbler and sends Now Playing", async () => {
  const api = await activated({ session: SIGNED_IN });
  api.handlers.started({ title: "Jóga", artist_name: "Björk", album_title: "Homogenic", duration_secs: 305.4 });
  await settle();
  const body = new URLSearchParams(api.posts[0]);
  assert.equal(body.get("method"), "track.updateNowPlaying");
  assert.equal(body.get("duration"), "305");
});

test("a signed-out scrobble is skipped with a message, without a network call", async () => {
  const api = await activated();
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  assert.equal(report.status, "skipped");
  assert.match(report.message, /Connect Last\.fm/);
  assert.equal(api.fetchCalls.length, 0);
});

test("a signed-in scrobble posts track.scrobble and reports sent", async () => {
  const api = await activated({ session: SIGNED_IN });
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk", album_title: "Homogenic" });
  assert.deepEqual(report, { status: "sent" });
  assert.equal(new URLSearchParams(api.posts[0]).get("method"), "track.scrobble");
});

test("a scrobble Last.fm ignored is reported skipped, with its reason", async () => {
  const api = await activated({
    session: SIGNED_IN,
    fetch: () => json({ scrobbles: { "@attr": { accepted: 0, ignored: 1 }, scrobble: { ignoredMessage: { code: "1", "#text": "Artist was ignored" } } } }),
  });
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  assert.deepEqual(report, { status: "skipped", message: "Last.fm ignored it: Artist was ignored" });
});

test("error 33 on a scrobble reports the Pro message, keeping the session", async () => {
  const api = await activated({ session: SIGNED_IN, fetch: () => json(PRO, 403) });
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  assert.deepEqual(report, { status: "failed", message: "Last.fm now requires a Pro subscription for this" });
  assert.ok(!api.accountStates.some((s) => s.state !== "signedIn"), "error 33 is not a sign-out");
  assert.ok(!api.storageWrites.some((k) => k.startsWith("cache:")), "nothing is cached");
});

test("another Last.fm error keeps its number and message", async () => {
  const api = await activated({ session: SIGNED_IN, fetch: () => json({ error: 11, message: "Service Offline" }, 503) });
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  assert.deepEqual(report, { status: "failed", message: "Last.fm error 11: Service Offline" });
});

test("a reply that isn't JSON says what came back", async () => {
  const api = await activated({
    session: SIGNED_IN,
    fetch: () => Promise.resolve({ status: 502, headers: {}, json: () => Promise.reject(new SyntaxError("Unexpected token <")) }),
  });
  const report = await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  assert.equal(report.status, "failed");
  assert.match(report.message, /HTTP 502/);
});

test("account_status answers from the session, without asking Last.fm", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "Al Ice" } });
  assert.deepEqual(await api.handlers.tools.account_status({}), {
    connected: true,
    username: "Al Ice",
    profileUrl: "https://www.last.fm/user/Al%20Ice",
  });
  assert.deepEqual(api.fetchCalls, []);

  const out = await activated();
  assert.deepEqual(await out.handlers.tools.account_status({}), { connected: false, username: null, profileUrl: null });
});

test("the settings panel has the account and no import sections", async () => {
  const api = await activated({ session: SIGNED_IN });
  const sections = api.viewData["lastfm-settings"].children.filter((c) => c.type === "section");
  assert.deepEqual(sections.map((s) => s.title), ["Account"]);
  const text = JSON.stringify(api.viewData["lastfm-settings"]);
  assert.doesNotMatch(text, /lastfm-import|toggle-auto|set-interval|set-loved/);
  assert.match(text, /Scrobbling as alice/);
});

test("the retired features' storage and schedules are cleared once", async () => {
  const api = await activated({ session: SIGNED_IN, stored: { lastfm_auto_import: { enabled: true }, lastfm_loved_auto: { enabled: true }, home_mixes: {} } });
  assert.deepEqual(api.storageDeletes.sort(), ["home_mixes", "lastfm_auto_import", "lastfm_loved_auto"]);
  assert.deepEqual(api.unregistered.sort(), ["auto-import", "auto-import-loved"]);
  assert.ok(api.storageWrites.includes("retired_reads_cleared"));

  const again = await activated({ session: SIGNED_IN, stored: { retired_reads_cleared: true } });
  assert.deepEqual(again.storageDeletes, []);
  assert.deepEqual(again.unregistered, []);
});

test("the manifest declares an updateUrl pointing at this repo", () => {
  // The app bundles this plugin; without updateUrl the bundled copy is never
  // checked for updates and releases from here would reach nobody.
  assert.equal(
    manifest.updateUrl,
    "https://github.com/outcast1000/viboplr-lastfm/releases/latest/download/update.json",
  );
});
