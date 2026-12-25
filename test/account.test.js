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

test("reports the stored user at activation, then adds the profile picture", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "alice" }, fetch: lastfm() });
  assert.deepEqual(api.accountStates[0], {
    state: "signedIn",
    user: { name: "alice", url: "https://www.last.fm/user/alice" },
  });
  assert.deepEqual(api.accountStates[api.accountStates.length - 1], {
    state: "signedIn",
    user: { name: "alice", url: "https://www.last.fm/user/alice", avatarUrl: AVATAR },
  });
});

test("a stored picture is reused, not fetched again", async () => {
  const api = await activated({ session: { sessionKey: "sk", username: "alice", avatarUrl: AVATAR }, fetch: lastfm() });
  assert.equal(api.fetchCalls.some((c) => c.url.indexOf("user.getInfo") >= 0), false);
  assert.deepEqual(api.accountStates, [
    { state: "signedIn", user: { name: "alice", url: "https://www.last.fm/user/alice", avatarUrl: AVATAR } },
  ]);
});

test("reports the user after connecting", async () => {
  const api = await activated({ fetch: lastfm() });
  api.handlers.deepLink("viboplr://lastfm-callback?token=t1");
  await settle();
  const last = api.accountStates[api.accountStates.length - 1];
  assert.equal(last.state, "signedIn");
  assert.equal(last.user.name, "alice");
  assert.equal(last.user.avatarUrl, AVATAR);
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
  api.handlers.likeChanged({ kind: "track", name: "Jóga", artistName: "Björk", liked: 1, previous: 0 });
  await settle();
  const last = api.accountStates[api.accountStates.length - 1];
  assert.equal(last.state, "expired");
  assert.equal(last.user.name, "alice");
  assert.match(last.message, /error 9/);
});

test("runs on a host without api.account", async () => {
  const api = await activated({ noAccount: true, session: { sessionKey: "sk", username: "alice" }, fetch: lastfm() });
  assert.equal(api.account, undefined);
  // No user.getInfo just for a picture nobody will show.
  assert.equal(api.fetchCalls.some((c) => c.url.indexOf("user.getInfo") >= 0), false);
  api.handlers.uiActions["lastfm-disconnect"]();
  await settle();
});
