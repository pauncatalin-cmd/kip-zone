const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const draw = require("../giveaway/draw-math");
const demo = require("../giveaway/demo");
const wheel = require("../giveaway/wheel-layout");
const scroll = require("../giveaway/scroll-layout");
const wheelPage = require("../giveaway/extragere/wheel");
const adminPage = require("../giveaway/admin/admin");
const { createMemoryRedis, createUpstashRedis, redisFromEnv } = require("../api/_lib/redis");
const api = require("../api/_lib/giveaway");
const claimApi = require("../api/_lib/claim");
const match = require("../tools/giveaway-collector/match");
const { extractTikTokChat } = require("../tools/giveaway-collector/tiktok");
const { extractMessages } = require("../tools/giveaway-collector/youtube");
const { postEntry } = require("../tools/giveaway-collector/post");
const { createStore } = require("../tools/giveaway-collector/store");

const INGEST = "ingest-secret-value-0123456789";
const ADMIN = "admin-secret-value-0123456789";
const OPEN = Date.parse(draw.CAMPAIGN.open);
const CLOSE = Date.parse(draw.CAMPAIGN.close);

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
}

function world(now) {
  return {
    redis: createMemoryRedis(),
    env: {
      UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "token",
      GIVEAWAY_INGEST_SECRET: INGEST,
      GIVEAWAY_ADMIN_SECRET: ADMIN,
    },
    now: () => now,
  };
}

async function call(handler, req, options) {
  const res = mockRes();
  await handler({
    method: req.method || "GET",
    headers: req.headers || {},
    body: req.body,
    query: req.query || {},
    url: req.url || "/",
  }, res, options);
  return res;
}

function auth(secret) {
  return { authorization: "Bearer " + secret };
}

function entry(over) {
  return Object.assign({
    platform: "tiktok",
    userId: "user-secret-42",
    handle: "ana",
    displayName: "Ana",
    liveId: "live-1",
    ts: "2026-12-10T12:00:00+02:00",
    messageId: "m1",
    command: "!gta6",
  }, over || {});
}

async function postEntryApi(options, body) {
  return call(api.handleEntry, { method: "POST", headers: auth(INGEST), body }, options);
}

test("campaign instants and sha256 stay fixed", async () => {
  assert.equal(OPEN, Date.UTC(2026, 10, 25, 22, 0, 0));
  assert.equal(CLOSE, Date.UTC(2026, 11, 24, 18, 0, 0));
  assert.equal(await draw.sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(await draw.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(await draw.uint48("seed-seed-seed-seed", "ab".repeat(32), 0), 82882069800385);
});

test("weighted tickets and the draw are deterministic", async () => {
  const pool = [{ key: "a", weight: 1 }, { key: "b", weight: 3 }];
  const counts = { a: 0, b: 0 };
  for (let ticket = 0; ticket < 4; ticket++) counts[pool[draw.indexForTicket(pool, ticket)].key] += 1;
  assert.deepEqual(counts, { a: 1, b: 3 });

  const people = [
    { key: "a", platform: "tiktok", handle: "ana", displayName: "Ana", weight: 1, dates: ["2026-12-01"] },
    { key: "b", platform: "youtube", handle: "bogdan", displayName: "Bogdan", weight: 3, dates: ["2026-12-02"] },
  ];
  const snapshotHash = await draw.sha256Hex(draw.canonicalJson(people));
  assert.equal(snapshotHash, "7b94f70f04884b1ba1682f7b52df3d8fd3d7b923633c42d921888b009c303842");
  const first = await draw.drawWinners(people, "test-seed-0123456789", snapshotHash, 5);
  const second = await draw.drawWinners(people, "test-seed-0123456789", snapshotHash, 5);
  assert.deepEqual(first, second);
  assert.deepEqual(first.picks.map((row) => row.handle), ["bogdan", "ana"]);

  for (const seed of ["alpha-seed-000000", "beta-seed-000000", "gamma-seed-000000"]) {
    const solo = await draw.drawWinners([people[1]], seed, snapshotHash, 5);
    assert.equal(solo.picks[0].handle, "bogdan");
  }
  let counter = 0;
  for (let i = 0; i < 30; i++) {
    const roll = await draw.uniformBelow("seed-seed-seed-seed", snapshotHash, 10, counter);
    counter = roll.counter;
    assert.ok(roll.value >= 0 && roll.value < 10);
  }
});

test("exact command, window, dedup and account age", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  const first = await postEntryApi(options, entry());
  assert.equal(first.statusCode, 201);
  const again = await postEntryApi(options, entry({ messageId: "m-again" }));
  assert.equal(again.statusCode, 200);
  assert.equal(again.body.status, "duplicate");
  assert.equal(await options.redis.command(["LLEN", "gta6:log"]), 1);

  for (const command of ["!gta6", "  !GTA6  ", "!\u200Bgta6"]) {
    const created = await postEntryApi(options, entry({
      command,
      userId: "cmd-user",
      liveId: "cmd-" + command.length,
      messageId: "cmd-" + command.length,
    }));
    assert.equal(created.statusCode, 201, command);
  }
  for (const command of ["!gta6!", "!gta6 te rog", "gta6", ""]) {
    const rejected = await postEntryApi(options, entry({ command, liveId: "bad-" + command.length, messageId: "bad-" + command.length }));
    assert.equal(rejected.statusCode, 400);
    assert.equal(rejected.body.error, "command");
  }

  const secondLive = await postEntryApi(options, entry({ liveId: "live-2", messageId: "m2" }));
  assert.equal(secondLive.statusCode, 201);
  assert.equal(secondLive.body.entries, 2);
  const otherPlatform = await postEntryApi(options, entry({
    platform: "youtube",
    userId: "user-secret-42",
    handle: "ana",
    liveId: "yt-1",
    messageId: "ym",
  }));
  assert.equal(otherPlatform.statusCode, 201);
  const sameName = await postEntryApi(options, entry({
    userId: "other-secret",
    handle: "ana",
    displayName: "Ana",
    liveId: "live-9",
    messageId: "m9",
  }));
  assert.equal(sameName.statusCode, 201);

  const atOpen = world(OPEN + 1000);
  assert.equal((await postEntryApi(atOpen, entry({ ts: OPEN, liveId: "open", messageId: "o" }))).statusCode, 201);
  assert.equal((await postEntryApi(options, entry({ ts: OPEN - 1, liveId: "early", messageId: "e" }))).statusCode, 403);
  const atClose = world(CLOSE);
  assert.equal((await postEntryApi(atClose, entry({ ts: CLOSE - 1, liveId: "last", messageId: "l" }))).statusCode, 201);
  assert.equal((await postEntryApi(atClose, entry({ ts: CLOSE, liveId: "after", messageId: "a" }))).body.error, "window");

  const young = await postEntryApi(options, entry({
    liveId: "young",
    messageId: "y",
    accountCreatedAt: Date.parse("2026-12-10T12:00:00+02:00") - draw.CAMPAIGN.minAccountAgeMs + 1,
  }));
  assert.equal(young.body.error, "account_age");
  const oldEnough = await postEntryApi(options, entry({
    liveId: "old",
    messageId: "old",
    accountCreatedAt: Date.parse("2026-12-10T12:00:00+02:00") - draw.CAMPAIGN.minAccountAgeMs,
  }));
  assert.equal(oldEnough.statusCode, 201);
  const unknownAge = await postEntryApi(options, entry({ liveId: "unknown-age", messageId: "ua" }));
  assert.equal(unknownAge.statusCode, 201);

  const tooSoon = await postEntryApi(world(Date.parse("2026-11-25T12:00:00+02:00")), entry({ ts: OPEN }));
  assert.equal(tooSoon.statusCode, 400);
});

test("leaderboard hides internal ids and banned accounts", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  await postEntryApi(options, entry({ userId: "UC_secret_999", handle: "zoran", displayName: "Zoran", liveId: "a", messageId: "1" }));
  await postEntryApi(options, entry({ userId: "UC_secret_999", handle: "zoran", displayName: "Zoran", liveId: "b", messageId: "2" }));
  await postEntryApi(options, entry({ userId: "id-ana", handle: "ana", displayName: "Ana Pop", liveId: "a", messageId: "3" }));
  await call(api.handleBan, {
    method: "POST",
    headers: auth(ADMIN),
    body: { platform: "tiktok", userId: "id-ana" },
  }, options);

  const board = await call(api.handleLeaderboard, { method: "GET" }, options);
  assert.equal(board.statusCode, 200);
  assert.equal(board.body.participants, 1);
  assert.equal(board.body.entries, 2);
  assert.equal(board.body.leaders.length, 1);
  assert.equal(board.body.leaders[0].handle, "zoran");
  assert.equal(board.body.leaders[0].platform, "tiktok");
  assert.equal(board.body.leaders[0].entries, 2);
  assert.equal(JSON.stringify(board.body).includes("UC_secret_999"), false);
  assert.equal(JSON.stringify(board.body).includes("id-ana"), false);
  assert.equal(Object.hasOwn(board.body.leaders[0], "userId"), false);

  const stats = await call(api.handleStats, { method: "GET" }, options);
  assert.equal(stats.body.participants, 1);
  assert.equal(stats.body.entries, 2);
  assert.equal(stats.body.open, true);

  const search = await call(api.handleSearch, { method: "GET", query: { q: "ana" } }, options);
  assert.equal(search.body.results.length, 0);
  const found = await call(api.handleSearch, { method: "GET", query: { q: "zor" } }, options);
  assert.equal(found.body.results[0].handle, "zoran");
  assert.equal(JSON.stringify(found.body).includes("UC_secret_999"), false);

  for (let i = 0; i < 20; i++) {
    await postEntryApi(options, entry({
      userId: "bulk-" + i,
      handle: "bulk" + String(i).padStart(2, "0"),
      displayName: "Bulk " + i,
      liveId: "bulk",
      messageId: "bulk-" + i,
    }));
  }
  const capped = await call(api.handleLeaderboard, { method: "GET" }, options);
  assert.equal(capped.body.leaders.length, 20);
  assert.equal(capped.body.participants, 21);
  assert.equal(capped.body.leaders[0].handle, "zoran");
});

test("missing redis is a clear error and secrets are compared", async () => {
  const stats = await call(api.handleStats, { method: "GET" }, { env: {} });
  assert.equal(stats.statusCode, 503);
  assert.equal(stats.body.configured, false);
  assert.match(stats.body.message, /UPSTASH_REDIS_REST_URL/);
  assert.match(stats.body.message, /KV_REST_API_URL/);
  assert.match(stats.body.message, /KV_REST_API_TOKEN/);
  const partial = redisFromEnv({ UPSTASH_REDIS_REST_URL: "http://example.upstash.io", UPSTASH_REDIS_REST_TOKEN: "x" });
  assert.equal(partial.ok, false);
  const fromMarketplace = redisFromEnv({
    KV_REST_API_URL: "https://example.upstash.io",
    KV_REST_API_TOKEN: "kv-token",
  });
  assert.equal(fromMarketplace.ok, true);
  const prefersUpstash = redisFromEnv({
    UPSTASH_REDIS_REST_URL: "http://insecure.example",
    UPSTASH_REDIS_REST_TOKEN: "a",
    KV_REST_API_URL: "https://example.upstash.io",
    KV_REST_API_TOKEN: "b",
  });
  assert.equal(prefersUpstash.ok, false);
  assert.match(prefersUpstash.message, /HTTPS/);

  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  const denied = await call(api.handleEntry, { method: "POST", headers: auth("nope"), body: entry() }, options);
  assert.equal(denied.statusCode, 401);
  const adminOnEntry = await call(api.handleEntry, { method: "POST", headers: auth(ADMIN), body: entry() }, options);
  assert.equal(adminOnEntry.statusCode, 401);
  const ingestOnBan = await call(api.handleBan, {
    method: "POST",
    headers: auth(INGEST),
    body: { platform: "tiktok", userId: "x" },
  }, options);
  assert.equal(ingestOnBan.statusCode, 401);

  const broken = {
    async command() { throw Object.assign(new Error("super-token"), { code: "redis" }); },
    async pipeline() { throw Object.assign(new Error("super-token"), { code: "redis" }); },
  };
  const failed = await call(api.handleStats, { method: "GET" }, { redis: broken, env: options.env });
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.body.error, "redis");
  assert.equal(String(failed.body.message).includes("super-token"), false);
});

test("commit, freeze and reveal stay deterministic and private", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  const seed = "test-seed-0123456789";
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", liveId: "l1", messageId: "1" }));
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", liveId: "l2", messageId: "2" }));
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", liveId: "l3", messageId: "3" }));
  await postEntryApi(options, entry({
    userId: "other-secret",
    handle: "=1+1",
    displayName: "Altul",
    liveId: "l1",
    messageId: "4",
  }));

  const tooEarly = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "freeze" },
  }, options);
  assert.equal(tooEarly.body.error, "too_early");

  const committed = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "commit", seed },
  }, options);
  assert.equal(committed.statusCode, 200);
  const storedCommit = await options.redis.command(["GET", "gta6:commit"]);
  assert.equal(storedCommit.includes(seed), false);
  assert.equal(committed.body.hash, await draw.sha256Hex(seed));

  const late = world(CLOSE + 60 * 1000);
  late.redis = options.redis;
  late.env = options.env;
  const beforeFreeze = await postEntryApi(late, entry({
    userId: "late-secret",
    handle: "tarziu",
    ts: CLOSE - 1000,
    liveId: "late",
    messageId: "late",
  }));
  assert.equal(beforeFreeze.statusCode, 201);
  const frozen = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "freeze" },
  }, late);
  assert.equal(frozen.statusCode, 200);
  const after = await postEntryApi(late, entry({
    userId: "blocked-secret",
    handle: "blocat",
    ts: CLOSE - 1000,
    liveId: "blocked",
    messageId: "blocked",
  }));
  assert.equal(after.body.error, "frozen");

  const wrong = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "reveal", seed: "not-the-real-seed-value" },
  }, late);
  assert.equal(wrong.statusCode, 403);
  const revealed = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "reveal", seed },
  }, late);
  assert.equal(revealed.statusCode, 200);
  assert.equal(typeof revealed.body.result.winner.userId, "string");
  assert.equal(revealed.body.result.winner.userId.length > 0, true);

  const pub = await call(api.handleDraw, { method: "GET", url: "/api/giveaway/draw?full=1" }, late);
  for (const secret of ["winner-secret", "other-secret", "late-secret"]) {
    assert.equal(JSON.stringify(pub.body).includes(secret), false);
  }
  assert.equal(pub.body.result.seed, seed);
  const again = await draw.drawWinners(pub.body.snapshot.list, seed, pub.body.snapshot.hash, draw.CAMPAIGN.reserves);
  assert.equal(again.picks[0].key, pub.body.result.winner.key);
  assert.equal(await draw.sha256Hex(draw.canonicalJson(pub.body.snapshot.list)), pub.body.snapshot.hash);

  const adminView = await call(api.handleDraw, { method: "GET", headers: auth(ADMIN) }, late);
  assert.equal(adminView.body.result.winner.userId, revealed.body.result.winner.userId);

  const csv = await call(api.handleExport, { method: "GET", headers: auth(ADMIN) }, late);
  assert.match(csv.body, /winner-secret/);
  assert.match(csv.body, /'=1\+1/);
  const publicCsv = await call(api.handleExport, { method: "GET" }, late);
  assert.equal(publicCsv.statusCode, 401);
});

test("upstash client does not leak the token", async () => {
  let seen;
  const client = createUpstashRedis("https://example.upstash.io/", "super-token", async (url, options) => {
    seen = { url, options };
    return { ok: true, async json() { return { result: "OK" }; } };
  });
  assert.equal(await client.command(["PING"]), "OK");
  assert.equal(seen.url, "https://example.upstash.io");
  assert.equal(seen.options.headers.Authorization, "Bearer super-token");
  const failing = createUpstashRedis("https://example.upstash.io", "super-token", async () => ({
    ok: false,
    status: 500,
    async text() { return "super-token failed"; },
  }));
  await assert.rejects(() => failing.command(["GET", "a"]), (error) => {
    assert.equal(error.message, "redis_http");
    assert.equal(error.message.includes("super-token"), false);
    return true;
  });
});

test("collector dedup, command and chat parsing", async () => {
  assert.equal(match.isExactCommand(" !GTA6 "), draw.isExactCommand(" !GTA6 "));
  assert.equal(match.isExactCommand("!gta6 extra"), false);
  const modern = extractTikTokChat({
    content: "!gta6",
    user: { id: "9001", displayId: "kipfan", nickname: "Fan" },
    common: { msgId: "abc", roomId: "77" },
  });
  assert.equal(modern.userId, "9001");
  assert.equal(modern.handle, "kipfan");
  const legacy = extractTikTokChat({ comment: "!gta6", userId: "12", uniqueId: "old", nickname: "Old" });
  assert.equal(legacy.userId, "12");
  assert.equal(legacy.handle, "old");
  const messages = extractMessages({
    items: [{
      id: "yt1",
      snippet: { type: "textMessageEvent", displayMessage: "!GTA6", publishedAt: "2026-12-10T12:00:00Z" },
      authorDetails: { channelId: "UCpublic", displayName: "Nume" },
    }, {
      id: "skip",
      snippet: { type: "superChatEvent", displayMessage: "!gta6" },
      authorDetails: { channelId: "UCx" },
    }],
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].userId, "UCpublic");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gta6-"));
  const store = createStore(dir);
  store.mark("tiktok\tu\tlive");
  store.mark("tiktok\tu\tlive");
  assert.equal(fs.readFileSync(path.join(dir, "seen.log"), "utf8"), "tiktok\tu\tlive\n");
  store.appendEvent({ type: "match" });
  assert.equal(createStore(dir).has("tiktok\tu\tlive"), true);

  let calls = 0;
  const posted = await postEntry({
    url: "https://kipzone.ro/api/giveaway/entry",
    secret: "s",
    payload: { command: "!gta6" },
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) return { ok: false, status: 503, async text() { return "{}"; } };
      return { ok: true, status: 201, async text() { return "{\"ok\":true,\"status\":\"created\"}"; } };
    },
  });
  assert.equal(posted.ok, true);
  assert.equal(calls, 3);
});

test("demo mode is local, labelled, and deterministic", async () => {
  assert.equal(demo.isDemo("?demo=1"), true);
  assert.equal(demo.isDemo("demo=1"), true);
  assert.equal(demo.isDemo("?demo=1&x=2"), true);
  assert.equal(demo.isDemo("?demo=true"), false);
  assert.equal(demo.isDemo(""), false);
  assert.equal(demo.BANNER, "SIMULARE – date de test");
  assert.equal(demo.RESERVES, 2);
  assert.ok(demo.ROSTER.length >= 25 && demo.ROSTER.length <= 40);
  const platforms = new Set(demo.ROSTER.map((row) => row[0]));
  assert.deepEqual([...platforms].sort(), ["tiktok", "youtube"]);
  for (const row of demo.ROSTER) {
    assert.match(row[1], /^test_/);
    assert.ok(row[2] >= 1 && row[2] <= 20);
  }
  const source = fs.readFileSync(path.join("giveaway", "demo.js"), "utf8");
  assert.equal(source.includes("fetch("), false);
  assert.equal(source.includes("UPSTASH"), false);
  const memory = {
    data: {},
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); },
    removeItem(key) { delete this.data[key]; },
  };
  assert.equal(demo.readDemoDraw(memory), null);
  const written = demo.writeDemoDraw({ seed: "demo-seed-1", drawId: "demo-seed-1" }, memory);
  assert.equal(written.drawn, true);
  assert.equal(demo.readDemoDraw(memory).seed, "demo-seed-1");
  demo.clearDemoDraw(memory);
  assert.equal(demo.readDemoDraw(memory), null);
  const first = await demo.build(draw);
  const second = await demo.build(draw);
  assert.equal(first.participants, demo.ROSTER.length);
  assert.equal(first.entries, demo.ROSTER.reduce((sum, row) => sum + row[2], 0));
  assert.equal(first.commitHash, await draw.sha256Hex(demo.SEED));
  assert.equal(first.snapshotHash, await draw.sha256Hex(draw.canonicalJson(first.list)));
  assert.equal(first.reservePicks.length, 2);
  assert.equal(first.winner.handle.startsWith("test_"), true);
  assert.deepEqual(first.winner.key, second.winner.key);
  assert.deepEqual(first.reservePicks.map((row) => row.key), second.reservePicks.map((row) => row.key));
  assert.equal(JSON.stringify(first.list).includes("demo-test-"), false);
  const page = fs.readFileSync(path.join("giveaway", "page.js"), "utf8");
  const demoStart = page.indexOf("async function runDemo");
  const demoEnd = page.indexOf("const demo = window.GiveawayDemo");
  assert.equal(page.slice(demoStart, demoEnd).includes("fetch("), false);
});

test("demo seeds change the winner and large wheels stay readable", async () => {
  assert.equal(demo.demoCount("?demo=1&n=300"), 300);
  assert.equal(demo.demoCount("?demo=1&n=1000"), 1000);
  assert.equal(demo.demoCount("?demo=1&n=99999"), 5000);
  assert.equal(demo.demoCount("?demo=1"), 0);
  assert.equal(demo.demoCount("?n=300"), 0);
  assert.equal(demo.demoSeed("?demo=1&seed=abc"), "abc");
  assert.equal(demo.demoSeed("?seed=abc"), "");
  assert.notEqual(demo.randomSeed(), demo.randomSeed());
  const generated = demo.generatedRoster(300);
  assert.equal(generated.length, 300);
  assert.match(generated[0][1], /^test_/);
  assert.equal(generated[0][2] >= 1 && generated[0][2] <= 20, true);
  const prepared = await demo.prepare(draw, 0);
  const seeds = ["alpha-seed-0123456789", "beta-seed-0123456789", "gamma-seed-0123456789", "delta-seed-0123456789"];
  const winners = new Set();
  for (const seed of seeds) {
    const once = await demo.drawWith(draw, prepared, seed);
    const twice = await demo.drawWith(draw, prepared, seed);
    assert.equal(once.winner.key, twice.winner.key);
    assert.equal(once.commitHash, await draw.sha256Hex(seed));
    winners.add(once.winner.key);
  }
  assert.ok(winners.size >= 2);

  const heavy = [{ handle: "light", weight: 1 }, { handle: "heavy", weight: 20 }];
  const ratio = wheel.layoutSlices(heavy);
  assert.ok(Math.abs(ratio[1].arc / ratio[0].arc - 20) < 1e-9);
  const crowd = [];
  for (let index = 0; index < 1000; index++) crowd.push({ handle: "test_" + index, weight: 1 });
  const packed = wheel.layoutSlices(crowd);
  assert.equal(packed.length, 1000);
  assert.equal(packed.filter((slice) => slice.label).length, 0);
  const varied = wheel.layoutSlices(demo.ROSTER.map((row) => ({ handle: row[1], weight: row[2] })));
  const labeled = varied.filter((slice) => slice.label);
  assert.ok(labeled.length > 0);
  assert.ok(labeled.length < varied.length);
  for (let i = 0; i < labeled.length; i++) {
    assert.ok(labeled[i].arc >= wheel.MIN_LABEL_ARC);
    for (let j = i + 1; j < labeled.length; j++) {
      assert.ok(wheel.angularDistance(labeled[i].mid, labeled[j].mid) >= wheel.MIN_GAP - 1e-9);
    }
  }
});

test("pages stay on the site theme and out of the homepage", () => {
  const page = fs.readFileSync(path.join("giveaway", "index.html"), "utf8");
  const wheel = fs.readFileSync(path.join("giveaway", "extragere", "index.html"), "utf8");
  for (const html of [page, wheel]) {
    assert.match(html, /class="subpage"/);
    assert.match(html, /class="back"/);
    assert.match(html, /class="eyebrow"/);
    assert.match(html, /class="fineprint"/);
    assert.match(html, /href="\/style\.css/);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i);
  }
  assert.match(page, /GIVEAWAY GTA 6/);
  assert.match(page, /id="gw-search"/);
  assert.match(page, /Clasament/);
  assert.match(page, /15000|15 secunde/);
  assert.match(page, /Animația de pe pagina extragerii are rol de prezentare/);
  assert.doesNotMatch(page, /[Rr]oat[aă]/);
  assert.match(wheel, /id="gw-scroll"/);
  assert.match(wheel, /Intrare gratuită\. Cadourile nu dau șanse în plus\./);
  assert.match(wheel, /Animația e doar de spectacol/);
  assert.match(wheel, /id="gw-rank-list"/);
  assert.match(wheel, /id="gw-claim"/);
  assert.match(wheel, /A răspuns în chat/);
  assert.match(wheel, /Confirmare în chat/);
  assert.doesNotMatch(wheel, /gw-wheel|gw-pointer|[Rr]oat[aă]/);
  assert.doesNotMatch(wheel, /SHA-256|seed/i);
  assert.equal(fs.readFileSync("index.html", "utf8").includes("/giveaway/admin"), false);
  assert.match(fs.readFileSync("index.html", "utf8"), /data-giveaway-lock/);
  assert.match(fs.readFileSync("index.html", "utf8"), /\/giveaway\/lock\.js/);
  assert.equal(fs.readFileSync("sitemap.xml", "utf8").includes("giveaway"), false);
  const config = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  const giveaway = config.headers.find((item) => item.source === "/giveaway(.*)");
  assert.match(giveaway.headers[0].value, /script-src 'self'/);
  assert.match(giveaway.headers[0].value, /connect-src 'self'/);
});

test("roster lists every eligible participant and stays cacheable", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  await postEntryApi(options, entry({ userId: "uid-zoran", handle: "zoran", displayName: "Zoran", liveId: "a", messageId: "1" }));
  await postEntryApi(options, entry({ userId: "uid-zoran", handle: "zoran", displayName: "Zoran", liveId: "b", messageId: "2" }));
  await postEntryApi(options, entry({ userId: "uid-ana", handle: "ana", displayName: "Ana", liveId: "a", messageId: "3" }));
  await postEntryApi(options, entry({
    platform: "youtube",
    userId: "uid-youtube",
    handle: "video",
    displayName: "Video",
    liveId: "yt",
    messageId: "yt",
  }));
  await call(api.handleBan, {
    method: "POST",
    headers: auth(ADMIN),
    body: { platform: "tiktok", userId: "uid-ana" },
  }, options);
  for (let i = 0; i < 20; i++) {
    await postEntryApi(options, entry({
      userId: "uid-bulk-" + i,
      handle: "bulk" + String(i).padStart(2, "0"),
      displayName: "Bulk " + i,
      liveId: "bulk",
      messageId: "bulk-" + i,
    }));
  }

  const board = await call(api.handleLeaderboard, { method: "GET" }, options);
  assert.equal(board.body.leaders.length, 20);
  assert.equal(board.body.participants, 22);
  const roster = await call(api.handleRoster, { method: "GET" }, options);
  assert.equal(roster.statusCode, 200);
  assert.equal(roster.headers["cache-control"], api.ROSTER_CACHE);
  assert.equal(roster.body.ok, true);
  assert.equal(roster.body.open, true);
  assert.equal(roster.body.frozen, false);
  assert.equal(roster.body.participants, 22);
  assert.equal(roster.body.entries, 23);
  assert.equal(roster.body.roster.length, 22);
  const encoded = JSON.stringify(roster.body);
  for (const secret of ["uid-zoran", "uid-ana", "uid-youtube", "uid-bulk-0"]) {
    assert.equal(encoded.includes(secret), false, secret);
  }
  assert.equal(encoded.includes("\"userId\""), false);
  assert.equal(encoded.includes("\"key\""), false);
  assert.equal(roster.body.roster.some((row) => row.handle === "ana"), false);
  const zoran = roster.body.roster.find((row) => row.handle === "zoran");
  assert.deepEqual(Object.keys(zoran).sort(), ["displayName", "entries", "handle", "platform"]);
  assert.equal(zoran.platform, "tiktok");
  assert.equal(zoran.displayName, "Zoran");
  assert.equal(zoran.entries, 2);
  const video = roster.body.roster.find((row) => row.handle === "video");
  assert.equal(video.platform, "youtube");
  assert.equal(video.entries, 1);
  assert.equal(roster.body.roster[0].platform, "tiktok");
  assert.equal(roster.body.roster[roster.body.roster.length - 1].platform, "youtube");
  assert.match(fs.readFileSync(path.join("api", "giveaway", "roster.js"), "utf8"), /handleRoster/);

  const posted = await call(api.handleRoster, { method: "POST" }, options);
  assert.equal(posted.statusCode, 405);
  const missing = await call(api.handleRoster, { method: "GET" }, { env: {} });
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.body.configured, false);
  assert.deepEqual(missing.body.roster, []);
  assert.equal(missing.headers["cache-control"], "no-store");

  const committed = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "commit", seed: "roster-seed-0123456789" },
  }, options);
  assert.equal(committed.statusCode, 200);
  const late = world(CLOSE + 60 * 1000);
  late.redis = options.redis;
  late.env = options.env;
  const frozen = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "freeze" },
  }, late);
  assert.equal(frozen.statusCode, 200);
  const after = await call(api.handleRoster, { method: "GET" }, late);
  assert.equal(after.body.frozen, true);
  assert.equal(after.body.open, false);
  assert.equal(JSON.stringify(after.body).includes("uid-zoran"), false);
});

test("wheel uses the live roster until reveal and does not spin early", () => {
  assert.ok(wheelPage.LIVE_MS >= 15000 && wheelPage.LIVE_MS <= 30000);
  assert.ok(wheelPage.STATE_MS >= 1000 && wheelPage.STATE_MS <= 2000);
  const roster = {
    ok: true,
    configured: true,
    open: true,
    frozen: false,
    roster: [
      { platform: "tiktok", handle: "ana", displayName: "Ana", entries: 2, userId: "uid-ana", key: "hash" },
      { platform: "youtube", handle: "ion", displayName: "Ion", entries: 1, userId: "uid-ion" },
    ],
  };
  const draw = { ok: true, configured: true, snapshot: null, result: null };
  const live = wheelPage.plan(draw, roster);
  assert.equal(live.mode, "live");
  assert.equal(live.spin, false);
  assert.equal(live.poll, true);
  assert.equal(live.people.length, 2);
  assert.deepEqual(Object.keys(live.people[0]).sort(), ["displayName", "entries", "handle", "platform"]);
  assert.equal(JSON.stringify(live.people).includes("uid-ana"), false);
  const slices = wheel.layoutSlices(live.people, "");
  assert.ok(Math.abs(slices[0].arc / slices[1].arc - 2) < 1e-9);
  assert.match(wheelPage.liveNote(live, roster), /Lista live/);
  assert.match(wheelPage.OPEN_NOTE, /doar la extragere/);
  assert.match(wheelPage.OPEN_NOTE, /mai multe intrări/);
  assert.doesNotMatch(wheelPage.OPEN_NOTE, /[Rr]oat|felie|învârte/);
  const idleRoster = Object.assign({}, roster, { open: false });
  const idle = wheelPage.plan(draw, idleRoster);
  assert.equal(idle.mode, "live");
  assert.equal(idle.spin, false);
  assert.equal(idle.poll, true);
  assert.match(wheelPage.liveNote(idle, idleRoster), /nu sunt deschise/);
  const empty = wheelPage.plan(draw, { ok: true, open: true, frozen: false, roster: [] });
  assert.equal(empty.people.length, 0);
  assert.equal(empty.spin, false);
  assert.equal(wheelPage.liveNote(empty, { open: true }), wheelPage.EMPTY_NOTE);
  const frozen = wheelPage.plan({
    ok: true,
    snapshot: { list: [{ key: "k", handle: "ana", weight: 2 }] },
    result: null,
  }, { ok: true, frozen: true, open: false, roster: [] });
  assert.equal(frozen.mode, "snapshot");
  assert.equal(frozen.spin, false);
  assert.equal(frozen.poll, true);
  const revealed = wheelPage.plan({
    ok: true,
    snapshot: { list: [{ key: "k", handle: "ana", weight: 2 }] },
    result: { winner: { key: "k", handle: "ana" } },
  }, null);
  assert.equal(revealed.mode, "snapshot");
  assert.equal(revealed.spin, true);
  assert.equal(revealed.poll, false);
  const source = fs.readFileSync(path.join("giveaway", "extragere", "wheel.js"), "utf8");
  assert.match(source, /\/api\/giveaway\/roster/);
  assert.match(source, /\/api\/giveaway\/state/);
  assert.match(source, /watchDraw/);
  assert.equal(wheelPage.drawIdOf({
    snapshot: { hash: "abc" },
    result: { at: "t1", winner: { key: "k", handle: "ana" } },
  }), "t1:abc:k");
  const renderLive = source.slice(source.indexOf("function renderLive"), source.indexOf("async function readJson"));
  assert.equal(renderLive.includes("spinToWinner"), false);
  assert.equal(renderLive.includes("spinSlices"), false);
});

test("name scroll lands on the chosen winner and clasament ranks by entries", () => {
  const people = [
    { key: "a", platform: "tiktok", handle: "ana", displayName: "Ana", weight: 1 },
    { key: "b", platform: "youtube", handle: "bogdan", displayName: "Bogdan", entries: 3 },
    { key: "c", platform: "tiktok", handle: "cara", displayName: "Cara", weight: 2 },
  ];
  const ranked = scroll.rankPeople(people);
  assert.deepEqual(ranked.map((row) => row.handle), ["bogdan", "cara", "ana"]);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].entries, 3);
  assert.ok(Math.abs(ranked[0].chance - 0.5) < 1e-9);
  assert.equal(scroll.formatChance(0.5).includes("%"), true);
  assert.equal(scroll.matchesQuery(ranked[0], "bog"), true);
  assert.equal(scroll.matchesQuery(ranked[0], "zzz"), false);
  const reel = scroll.buildReel(people, { key: "c", handle: "cara" }, { loops: 6, random: scroll.mulberry32(7) });
  assert.equal(reel.winner.key, "c");
  assert.equal(reel.items[reel.landIndex].key, "c");
  assert.equal(reel.items[reel.landIndex].handle, "cara");
  const again = scroll.buildReel(people, "c", { loops: 6, random: scroll.mulberry32(7) });
  assert.equal(again.items[again.landIndex].key, "c");
  assert.equal(scroll.pictureOf({ avatarUrl: "https://example.com/a.png" }), "https://example.com/a.png");
  assert.equal(scroll.pictureOf({ handle: "ana" }), "");
  assert.equal(scroll.scrollEase(0), 0);
  assert.equal(scroll.scrollEase(1), 1);
  assert.ok(scroll.scrollEase(0.5) > 0.5);
});

test("admin page stays private and off the public site", () => {
  const adminHtml = fs.readFileSync(path.join("giveaway", "admin", "index.html"), "utf8");
  const adminJs = fs.readFileSync(path.join("giveaway", "admin", "admin.js"), "utf8");
  assert.match(adminHtml, /class="subpage"/);
  assert.match(adminHtml, /class="back"/);
  assert.match(adminHtml, /class="eyebrow"/);
  assert.match(adminHtml, /class="fineprint"/);
  assert.match(adminHtml, /href="\/style\.css/);
  assert.match(adminHtml, /src="\/giveaway\/admin\/admin\.js/);
  assert.match(adminHtml, /name="robots"\s+content="noindex,\s*nofollow"/);
  assert.match(adminHtml, /Deconectare \/ Șterge parola/);
  assert.match(adminHtml, /Generează seed aleator/);
  assert.match(adminHtml, /Copiază seed/);
  assert.match(adminHtml, /Publică hash \(Commit\)/);
  assert.match(adminHtml, /Îngheață lista \(Freeze\)/);
  assert.match(adminHtml, /24 decembrie 2026/);
  assert.match(adminHtml, /19:00/);
  assert.match(adminHtml, /Extrage câștigătorul \(Reveal\)/);
  assert.match(adminHtml, /id="admin-live-draw"/);
  assert.match(adminHtml, />Extrage câștigătorul</);
  assert.match(adminHtml, /<summary>Avansat<\/summary>/);
  assert.match(adminHtml, /Nu mai sunt rezerve/);
  assert.match(adminHtml, /href="\/giveaway\/extragere\/"/);
  assert.match(adminHtml, /id="admin-demo-banner"/);
  assert.match(adminHtml, /Resetează simularea/);
  assert.match(adminHtml, /src="\/giveaway\/demo\.js/);
  assert.match(adminHtml, /value="tiktok"/);
  assert.match(adminHtml, /value="youtube"/);
  assert.match(adminHtml, />Ban</);
  assert.match(adminHtml, />Unban</);
  assert.match(adminHtml, /gta6-entries\.csv/);
  assert.match(adminHtml, /Reîmprospătează/);
  assert.match(adminHtml, /Anunță câștigătorul și pornește cele 3 minute/);
  assert.match(adminHtml, /Treci la rezerva următoare/);
  assert.match(adminHtml, /Confirmă răspunsul/);
  assert.match(adminHtml, /nu salvează seed-ul/i);
  assert.doesNotMatch(adminHtml, /<script(?![^>]*\ssrc=)/i);
  assert.doesNotMatch(adminHtml, /\son[a-z]+=/i);
  assert.match(adminJs, /sessionStorage/);
  assert.match(adminJs, /Authorization/);
  assert.match(adminJs, /Bearer /);
  assert.match(adminJs, /crypto\.getRandomValues/);
  assert.match(adminJs, /\/api\/giveaway\/stats/);
  assert.match(adminJs, /\/api\/giveaway\/draw/);
  assert.match(adminJs, /\/api\/giveaway\/ban/);
  assert.match(adminJs, /\/api\/giveaway\/unban/);
  assert.match(adminJs, /\/api\/giveaway\/export/);
  assert.match(adminJs, /\/api\/giveaway\/claim/);
  assert.match(adminJs, /\/api\/giveaway\/verify/);
  assert.match(adminJs, /Parolă greșită/);
  assert.doesNotMatch(adminJs, /Bearer\s+[A-Za-z0-9]{16,}/);

  const seed = adminPage.randomSeedHex();
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.notEqual(seed, adminPage.randomSeedHex());
  assert.deepEqual(adminPage.authHeaders("secret-value"), {
    Accept: "application/json",
    Authorization: "Bearer secret-value",
  });
  assert.deepEqual(adminPage.drawPayload("commit", seed), { action: "commit", seed: seed });
  assert.deepEqual(adminPage.drawPayload("freeze"), { action: "freeze" });
  assert.deepEqual(adminPage.drawPayload("reveal", seed), { action: "reveal", seed: seed });
  assert.deepEqual(adminPage.drawPayload("live"), { action: "live" });
  assert.deepEqual(adminPage.banPayload("youtube", "abc"), { platform: "youtube", userId: "abc" });
  assert.equal(adminPage.EXPORT_NAME, "gta6-entries.csv");
  assert.equal(adminPage.STORAGE_KEY, "kipzone.giveaway.adminSecret");
  assert.equal(adminPage.failureText({ status: 409 }, { message: "Lista este deja înghețată." }, "x"), "Lista este deja înghețată.");
  assert.equal(adminPage.failureText({ status: 401 }, { message: "Neautorizat." }, "x"), "Parolă greșită");
  assert.equal(adminPage.loginFailureText({ status: 401 }, { message: "Neautorizat." }), "Parolă greșită");
  assert.equal(adminPage.WRONG_PASSWORD, "Parolă greșită");
  assert.equal(adminPage.failureText({ status: 500 }, {}, "Încearcă din nou."), "Încearcă din nou.");
  assert.equal(adminPage.ENDPOINTS.verify, "/api/giveaway/verify");
  const open = adminPage.describeStatus({
    ok: true,
    configured: true,
    open: true,
    frozen: false,
    revealed: false,
    participants: 3,
    entries: 5,
    commitHash: null,
  }, { ok: true, configured: true, commit: null, snapshot: null, result: null });
  assert.equal(open.configured, true);
  assert.equal(open.phase, "Deschisă");
  assert.equal(open.participants, 3);
  assert.equal(open.entries, 5);
  assert.equal(open.commitHash, "");
  const revealed = adminPage.describeStatus({
    ok: true,
    configured: true,
    open: false,
    frozen: true,
    revealed: true,
    participants: 3,
    entries: 5,
    commitHash: "abc",
  }, {
    ok: true,
    commit: { hash: "abc" },
    snapshot: { hash: "def", participants: 3, entries: 5 },
    result: { winner: { handle: "ana", platform: "tiktok", entries: 2, userId: "uid-ana" } },
  });
  assert.equal(revealed.phase, "Câștigător extras");
  assert.equal(revealed.commitHash, "abc");
  assert.equal(revealed.snapshotHash, "def");
  assert.match(adminPage.winnerLine(revealed && {
    result: { winner: { handle: "ana", platform: "tiktok", entries: 2, userId: "uid-ana" } },
  }), /@ana/);
  assert.equal(adminPage.describeStatus({ ok: false, configured: false }, null).phase, "Neconfigurată");
  assert.match(adminPage.CONFIRM.freeze, /24 decembrie 2026/);
  assert.match(adminPage.CONFIRM.freeze, /19:00/);
  assert.match(adminPage.CONFIRM.freeze, /Europa\/București/);
  assert.match(adminPage.CONFIRM.reveal, /nu se mai poate schimba/);
  assert.equal(adminPage.formatRemain(180000), "3:00");
  assert.equal(adminPage.formatRemain(0), "0:00");
  assert.equal(adminPage.claimPhase({ ok: true, revealed: true, claim: null }), "Așteaptă anunțul");

  const pages = [
    "index.html",
    "shop.html",
    path.join("shop", "index.html"),
    path.join("setup", "index.html"),
    path.join("giveaway", "index.html"),
    path.join("giveaway", "extragere", "index.html"),
  ];
  for (const file of pages) {
    assert.equal(fs.readFileSync(file, "utf8").includes("/giveaway/admin"), false, file);
  }
  assert.equal(fs.readFileSync("sitemap.xml", "utf8").includes("giveaway"), false);
  assert.match(fs.readFileSync("robots.txt", "utf8"), /Disallow:\s*\/giveaway\/admin\//);
  const config = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  const giveawayHeaders = config.headers.find((item) => item.source === "/giveaway(.*)");
  assert.match(giveawayHeaders.headers[0].value, /script-src 'self'/);
  assert.match(giveawayHeaders.headers[0].value, /connect-src 'self'/);
  const robotsHeader = config.headers.find((item) => item.source === "/giveaway/admin(.*)");
  assert.match(robotsHeader.headers[0].value, /noindex,\s*nofollow/);
});

async function revealWorld() {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  const seed = "claim-seed-0123456789";
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", displayName: "Ana", liveId: "l1", messageId: "1" }));
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", displayName: "Ana", liveId: "l2", messageId: "2" }));
  await postEntryApi(options, entry({ userId: "reserve-secret", handle: "bogdan", displayName: "Bogdan", liveId: "l1", messageId: "3" }));
  await call(api.handleDraw, { method: "POST", headers: auth(ADMIN), body: { action: "commit", seed } }, options);
  const late = world(CLOSE + 60 * 1000);
  late.redis = options.redis;
  late.env = options.env;
  await call(api.handleDraw, { method: "POST", headers: auth(ADMIN), body: { action: "freeze" } }, late);
  const revealed = await call(api.handleDraw, { method: "POST", headers: auth(ADMIN), body: { action: "reveal", seed } }, late);
  return { late, revealed };
}

test("claim window uses server time, hides ids, and confirms the announced account", async () => {
  const { late, revealed } = await revealWorld();
  assert.equal(revealed.statusCode, 200);
  const winnerId = revealed.body.result.winner.userId;
  const winnerPlatform = revealed.body.result.winner.platform;
  const reserveId = revealed.body.result.reserves[0].userId;

  const before = await call(claimApi.handleClaim, { method: "GET" }, late);
  assert.equal(before.statusCode, 200);
  assert.equal(before.body.revealed, true);
  assert.equal(before.body.claim.status, "waiting");
  assert.equal(before.body.claim.remainingMs, claimApi.CLAIM_MS);
  assert.equal(JSON.stringify(before.body).includes(winnerId), false);
  const startedMs = before.body.claim.startedMs;

  const pub = await call(claimApi.handleClaim, { method: "GET" }, late);
  assert.equal(pub.body.claim.handle, revealed.body.result.winner.handle);
  assert.equal(Object.hasOwn(pub.body.claim, "userId"), false);
  assert.equal(JSON.stringify(pub.body).includes(winnerId), false);
  assert.equal(pub.body.watch, undefined);

  const watch = await call(claimApi.handleClaim, { method: "GET", headers: auth(INGEST) }, late);
  assert.equal(watch.body.watch.userId, winnerId);
  assert.equal(watch.body.watch.platform, winnerPlatform);
  assert.equal(watch.body.watch.status, "waiting");

  const stranger = await call(claimApi.handleClaimChat, {
    method: "POST",
    headers: auth(INGEST),
    body: {
      platform: winnerPlatform,
      userId: "someone-else",
      messageId: "x1",
      message: "sunt aici",
      ts: startedMs + 1000,
    },
  }, late);
  assert.equal(stranger.statusCode, 403);
  assert.equal(stranger.body.error, "mismatch");

  const sameName = await call(claimApi.handleClaimChat, {
    method: "POST",
    headers: auth(INGEST),
    body: {
      platform: winnerPlatform,
      userId: reserveId,
      messageId: "x2",
      message: "sunt aici",
      ts: startedMs + 1500,
    },
  }, late);
  assert.equal(sameName.body.error, "mismatch");

  late.now = () => startedMs + 4000;
  const confirmed = await call(claimApi.handleClaimChat, {
    method: "POST",
    headers: auth(INGEST),
    body: {
      platform: winnerPlatform,
      userId: winnerId,
      handle: revealed.body.result.winner.handle,
      messageId: "win-1",
      message: "sunt aici, mulțumesc",
      ts: startedMs + 3500,
    },
  }, late);
  assert.equal(confirmed.statusCode, 201);
  assert.equal(confirmed.body.status, "confirmed");

  const after = await call(claimApi.handleClaim, { method: "GET" }, late);
  assert.equal(after.body.claim.status, "confirmed");
  assert.equal(after.body.claim.confirmedText, "sunt aici, mulțumesc");
  assert.equal(after.body.claim.messages[0].text, "sunt aici, mulțumesc");
  assert.equal(after.body.claim.remainingMs, 0);
  assert.equal(JSON.stringify(after.body).includes(winnerId), false);

  const nextBlocked = await call(claimApi.handleClaim, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "next", round: 0 },
  }, late);
  assert.equal(nextBlocked.statusCode, 409);
});

test("expired claim auto-advances to the reserve once", async () => {
  const { late, revealed } = await revealWorld();
  const announced = await call(claimApi.handleClaim, { method: "GET" }, late);
  const startedMs = announced.body.claim.startedMs;
  late.now = () => startedMs + claimApi.CLAIM_MS + 1;
  const expired = await call(claimApi.handleClaim, { method: "GET" }, late);
  assert.equal(expired.body.claim.status, "expired");
  assert.equal(expired.body.phase, "expired");

  late.now = () => startedMs + claimApi.CLAIM_MS + claimApi.HOLD_MS + 1;
  const first = await call(claimApi.handleClaim, { method: "GET" }, late);
  const second = await call(claimApi.handleClaim, { method: "GET", headers: auth(ADMIN) }, late);
  assert.equal(first.body.claim.role, "reserve");
  assert.equal(first.body.claim.status, "waiting");
  assert.equal(first.body.claim.handle, revealed.body.result.reserves[0].handle);
  assert.equal(first.body.claim.history[0].status, "expired");
  assert.equal(second.body.claim.round, first.body.claim.round);
  assert.equal(second.body.claim.startedMs, first.body.claim.startedMs);

  const watch = await call(claimApi.handleClaim, { method: "GET", headers: auth(INGEST) }, late);
  assert.equal(watch.body.watch.userId, revealed.body.result.reserves[0].userId);

  const stale = await call(claimApi.handleClaim, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "next", round: 0 },
  }, late);
  assert.equal(stale.statusCode, 200);
  assert.equal(stale.body.status, "unchanged");
  assert.equal(stale.body.claim.round, first.body.claim.round);

  const denied = await call(claimApi.handleClaim, { method: "POST", body: { action: "announce" } }, late);
  assert.equal(denied.statusCode, 401);
  const ingestDenied = await call(claimApi.handleClaimChat, {
    method: "POST",
    headers: auth(ADMIN),
    body: { platform: "tiktok", userId: "x", messageId: "m", message: "hei", ts: Date.now() },
  }, late);
  assert.equal(ingestDenied.statusCode, 401);
});

test("live draw is automatic, fair and idempotent", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  await postEntryApi(options, entry({ userId: "winner-secret", handle: "ana", liveId: "l1", messageId: "1" }));
  await postEntryApi(options, entry({ userId: "reserve-secret", handle: "bogdan", liveId: "l1", messageId: "2" }));
  const early = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "live" },
  }, options);
  assert.equal(early.body.error, "too_early");

  const late = world(CLOSE + 60 * 1000);
  late.redis = options.redis;
  late.env = options.env;
  const first = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "live" },
  }, late);
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.status, "revealed");
  assert.equal(typeof first.body.result.seed, "string");
  assert.equal(first.body.result.seed.length, 64);
  const storedCommit = await options.redis.command(["GET", "gta6:commit"]);
  assert.equal(JSON.parse(storedCommit).hash, await draw.sha256Hex(first.body.result.seed));
  const pub = await call(api.handleDraw, { method: "GET", url: "/api/giveaway/draw?full=1" }, late);
  assert.equal(JSON.stringify(pub.body).includes("winner-secret"), false);
  const againDraw = await draw.drawWinners(pub.body.snapshot.list, pub.body.result.seed, pub.body.snapshot.hash, draw.CAMPAIGN.reserves);
  assert.equal(againDraw.picks[0].key, pub.body.result.winner.key);

  const second = await call(api.handleDraw, {
    method: "POST",
    headers: auth(ADMIN),
    body: { action: "live" },
  }, late);
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.status, "already_drawn");
  assert.equal(second.body.result.winner.key, first.body.result.winner.key);
  assert.equal(second.body.result.seed, first.body.result.seed);

  const claim = await call(claimApi.handleClaim, { method: "GET" }, late);
  assert.equal(claim.body.claim.status, "waiting");
  assert.equal(claim.body.claim.handle, first.body.result.winner.handle);
  assert.equal(claim.body.claim.remainingMs, claimApi.CLAIM_MS);

  const state = await call(api.handleState, { method: "GET" }, late);
  assert.equal(state.statusCode, 200);
  assert.equal(state.body.revealed, true);
  assert.equal(state.body.frozen, true);
  assert.equal(typeof state.body.drawId, "string");
  assert.equal(state.headers["cache-control"], "no-store");
  assert.equal(JSON.stringify(state.body).includes("winner-secret"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(state.body, "result"), false);
});

test("draw state stays light and admin password is checked immediately", async () => {
  const options = world(Date.parse("2026-12-10T18:00:00+02:00"));
  await postEntryApi(options, entry({ userId: "secret-user", handle: "ana", messageId: "s1" }));
  const before = await call(api.handleState, { method: "GET" }, options);
  assert.equal(before.statusCode, 200);
  assert.equal(before.body.ok, true);
  assert.equal(before.body.revealed, false);
  assert.equal(before.body.drawId, null);
  assert.equal(before.body.open, true);
  assert.equal(JSON.stringify(before.body).includes("secret-user"), false);
  assert.equal(JSON.stringify(before.body).includes("roster"), false);

  const missing = await call(api.handleState, { method: "GET" }, { env: {} });
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.body.revealed, false);

  const posted = await call(api.handleState, { method: "POST" }, options);
  assert.equal(posted.statusCode, 405);

  const noAuth = await call(api.handleVerify, { method: "GET" }, options);
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.body.message, "Parolă greșită");
  const wrong = await call(api.handleVerify, { method: "POST", headers: auth("wrong-password") }, options);
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.body.message, "Parolă greșită");
  const ok = await call(api.handleVerify, { method: "GET", headers: auth(ADMIN) }, options);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.ok, true);
  const ingest = await call(api.handleVerify, { method: "GET", headers: auth(INGEST) }, options);
  assert.equal(ingest.statusCode, 401);
  const unconfigured = await call(api.handleVerify, { method: "GET", headers: auth(ADMIN) }, { env: {} });
  assert.equal(unconfigured.statusCode, 503);
  const drawRoute = fs.readFileSync(path.join("api", "giveaway", "draw.js"), "utf8");
  assert.match(drawRoute, /handleState/);
  assert.match(drawRoute, /handleVerify/);
  const vercel = fs.readFileSync("vercel.json", "utf8");
  assert.match(vercel, /\/api\/giveaway\/state/);
  assert.match(vercel, /\/api\/giveaway\/draw\?state=1/);
  assert.match(vercel, /\/api\/giveaway\/verify/);
  assert.match(vercel, /\/api\/giveaway\/draw\?verify=1/);
  assert.equal(fs.existsSync(path.join("api", "giveaway", "state.js")), false);
  assert.equal(fs.existsSync(path.join("api", "giveaway", "verify.js")), false);
});

test("collector can derive claim urls from the entry endpoint", () => {
  const collector = require("../tools/giveaway-collector/collector");
  assert.equal(
    collector.siblingUrl("https://kipzone.ro/api/giveaway/entry", "claim"),
    "https://kipzone.ro/api/giveaway/claim"
  );
  assert.equal(
    collector.siblingUrl("https://kipzone.ro/api/giveaway/entry", "claim-chat"),
    "https://kipzone.ro/api/giveaway/claim-chat"
  );
  const source = fs.readFileSync(path.join("tools", "giveaway-collector", "collector.js"), "utf8");
  assert.match(source, /submitClaim/);
  assert.match(source, /watchClaimLoop/);
  assert.match(source, /claim-chat/);
});

test("giveaway button locks only after the drawing finishes", () => {
  const lock = require("../giveaway/lock");
  const close = lock.CLOSE_MS;
  const fallback = lock.FALLBACK_MS;
  assert.equal(close, Date.parse("2026-12-24T20:00:00+02:00"));
  assert.equal(fallback, Date.parse("2026-12-25T00:00:00+02:00"));
  assert.equal(lock.shouldLock({ now: close - 1, apiOk: true, claimStatus: "confirmed" }), false);
  assert.equal(lock.shouldLock({ now: close + 1000, apiOk: true, claimStatus: "waiting" }), false);
  assert.equal(lock.shouldLock({ now: close + 1000, apiOk: true, claimStatus: "expired" }), false);
  assert.equal(lock.shouldLock({ now: close + 1000, apiOk: true, claimStatus: "confirmed" }), true);
  assert.equal(lock.shouldLock({ now: close + 1000, apiOk: true, claimStatus: "exhausted" }), true);
  assert.equal(lock.shouldLock({ now: close + 1000, apiOk: false, claimStatus: "" }), false);
  assert.equal(lock.shouldLock({ now: fallback, apiOk: false, claimStatus: "" }), true);
  assert.equal(lock.shouldLock({ now: fallback + 1000, apiOk: true, claimStatus: "waiting" }), false);
  assert.equal(lock.shouldLock({ now: close - 1, apiOk: false, force: true }), true);
  assert.equal(lock.forceLock("?gwlock=1", "kipzone.ro"), false);
  assert.equal(lock.forceLock("?gwlock=1", "kip-zone-preview.vercel.app"), true);
  assert.equal(lock.forceLock("?gwlock=1", "localhost"), true);
  assert.equal(lock.LOCK_LABEL, "Giveaway încheiat");
  const source = fs.readFileSync(path.join("giveaway", "lock.js"), "utf8");
  assert.match(source, /\/api\/giveaway\/claim/);
  assert.doesNotMatch(source, /UPSTASH|GIVEAWAY_ADMIN_SECRET/);
});
