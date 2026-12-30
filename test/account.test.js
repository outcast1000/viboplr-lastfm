// The account contract (api.account.set, contributes.account): the plugin
// tells the host who is signed in, so its Accounts list (desktop Settings,
// Vibo Mobile) can show it and run Connect / Disconnect.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPlugin } = require("./harness/sandbox.js");
const { makeMockApi, settle } = require("./harness/mock-api.js");

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));

const AVATAR = "https://lastfm.freetls.fastly.net/i/u/300x300/alice.png";

function json(body) {
  return Promise.resolve({
    status: 200,
    headers: {},
    json: function () { return Promise.resolve(body); },
    text: function () { return Promise.resolve(JSON.stringify(body)); },
  });
}

// user.getInfo answers with a profile picture; signed POSTs answer `post`.
function lastfm(post) {
  return function (url, init) {
    if (init && init.method === "POST") return json(post || {});
    if (url.indexOf("method=user.getInfo") >= 0) {
      return json({ user: { name: "alice", image: [
        { size: "small", "#text": "https://lastfm.freetls.fastly.net/i/u/34s/alice.png" },
        { size: "extralarge", "#text": AVATAR },
      ] } });
    }
    if (url.indexOf("method=auth.getSession") >= 0) return json({ session: { key: "sk-new", name: "alice" } });
    return json({});
  };
}

async function activated(opts) {
  const api = makeMockApi(opts);
  loadPlugin().activate(api);
  await settle();
  return api;
}

test("declares the account with its own Connect / Disconnect actions", async () => {
  assert.deepEqual(manifest.contributes.account, {
    label: "Last.fm",
    signInAction: "lastfm-connect",
    signOutAction: "lastfm-disconnect",
  });
  const api = await activated();
  assert.equal(typeof api.handlers.uiActions["lastfm-connect"], "function");
  assert.equal(typeof api.handlers.uiActions["lastfm-disconnect"], "function");
});

test("reports signed out at activation when there is no session", async () => {
  const api = await activated({ fetch: lastfm() });
  assert.deepEqual(api.accountStates, [{ state: "signedOut" }]);
});

test("reports the stored user at activation, and asks Last.fm nothing (user.getInfo is refused now)", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "alice" }, fetch: lastfm() });
  assert.deepEqual(api.accountStates, [
    { state: "signedIn", user: { name: "alice", url: "https://www.last.fm/user/alice" } },
  ]);
  assert.deepEqual(api.fetchCalls, []);
});

test("a picture an earlier version stored is still shown", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "alice", avatarUrl: AVATAR }, fetch: lastfm() });
  assert.equal(api.fetchCalls.some((c) => c.url.indexOf("user.getInfo") >= 0), false);
  assert.deepEqual(api.accountStates, [
    { state: "signedIn", user: { name: "alice", url: "https://www.last.fm/user/alice", avatarUrl: AVATAR } },
  ]);
});

test("reports the user after connecting, from the session alone", async () => {
  const api = await activated({ fetch: lastfm() });
  api.handlers.deepLink("viboplr://lastfm-callback?token=t1");
  await settle();
  assert.deepEqual(api.accountStates[api.accountStates.length - 1], {
    state: "signedIn",
    user: { name: "alice", url: "https://www.last.fm/user/alice" },
  });
  assert.equal(api.fetchCalls.some((c) => c.url.indexOf("user.getInfo") >= 0), false);
});

test("a sign-in Last.fm refuses with error 33 says so in the settings panel", async () => {
  const api = await activated({
    fetch: (url, init) => (url.indexOf("auth.getSession") >= 0
      ? json({ error: 33, message: "Pro Required" })
      : lastfm()(url, init)),
  });
  api.handlers.deepLink("viboplr://lastfm-callback?token=t1");
  await settle();
  assert.match(JSON.stringify(api.viewData["lastfm-settings"]), /Couldn't connect: Last.fm now requires a Pro subscription for this/);
  assert.ok(!api.accountStates.some((s) => s.state === "signedIn"));
});

test("Disconnect reports signed out", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "alice", avatarUrl: AVATAR }, fetch: lastfm() });
  api.handlers.uiActions["lastfm-disconnect"]();
  await settle();
  assert.deepEqual(api.accountStates[api.accountStates.length - 1], { state: "signedOut" });
});

test("a session Last.fm rejects (error 9) is reported expired, keeping the user", async () => {
  const api = await activated({
    session: { sessionKey: "sk", username: "alice", avatarUrl: AVATAR },
    fetch: lastfm({ error: 9, message: "Invalid session key" }),
  });
  await api.handlers.scrobbled({ title: "Jóga", artist_name: "Björk" });
  await settle();
  const last = api.accountStates[api.accountStates.length - 1];
  assert.equal(last.state, "expired");
  assert.equal(last.user.name, "alice");
  assert.match(last.message, /error 9/);
});

test("runs on a host without api.account", async () => {
  const api = await activated({ noAccount: true, session: { sessionKey: "sk", username: "alice" }, fetch: lastfm() });
  assert.equal(api.account, undefined);
  api.handlers.uiActions["lastfm-disconnect"]();
  await settle();
});

test("activate returns its start, so the host waits for the key and the session", async () => {
  const api = makeMockApi({ fetch: lastfm(), session: { sessionKey: "sk", username: "alice", avatarUrl: AVATAR } });
  const started = loadPlugin().activate(api);
  assert.equal(typeof (started && started.then), "function");
  await started;
  assert.deepEqual(api.accountStates[0], { state: "signedIn", user: { name: "alice", url: "https://www.last.fm/user/alice", avatarUrl: AVATAR } });
});

test("Connect pressed while the key loads waits for it, never opening api_key=null", async () => {
  const opened = [];
  const waiting = [];
  const giveKey = () => waiting.forEach((r) => r("test-key"));
  const api = makeMockApi({ fetch: lastfm() });
  api.env.get = () => new Promise((r) => waiting.push(r));
  api.network.openUrl = (u) => { opened.push(u); return Promise.resolve(); };
  loadPlugin().activate(api);
  const connecting = api.handlers.uiActions["lastfm-connect"]();
  await settle();
  assert.deepEqual(opened, []);
  giveKey();
  await connecting;
  assert.equal(opened.length, 1);
  assert.match(opened[0], /api_key=test-key/);
});

test("Connect without a key in the build fails, saying so", async () => {
  const api = makeMockApi({ fetch: lastfm() });
  api.env.get = () => Promise.resolve(null);
  loadPlugin().activate(api);
  await settle();
  await assert.rejects(api.handlers.uiActions["lastfm-connect"](), /no Last.fm API key/);
});

test("a Disconnect before the stored session is read keeps it signed out", async () => {
  let giveSession;
  const api = makeMockApi({ fetch: lastfm() });
  const get = api.storage.get;
  api.storage.get = (k) => (k === "lastfm_session" ? new Promise((r) => (giveSession = r)) : get(k));
  loadPlugin().activate(api);
  await settle();
  api.handlers.uiActions["lastfm-disconnect"]();
  giveSession({ sessionKey: "sk", username: "alice" });
  await settle();
  assert.ok(!api.accountStates.some((s) => s.state === "signedIn"), JSON.stringify(api.accountStates));
});
