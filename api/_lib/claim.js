const giveaway = require("./giveaway");
const draw = require("../../giveaway/draw-math");

const CLAIM_MS = 3 * 60 * 1000;
const HOLD_MS = 6 * 1000;
const GRACE_MS = 20 * 1000;
const SKEW_MS = 5 * 1000;
const MAX_MESSAGES = 20;
const CLAIM_KEY = "gta6:claim";

function ingestSecret(env) {
  return (env && env.GIVEAWAY_INGEST_SECRET) || "";
}

function isIngest(req, env) {
  const secret = ingestSecret(env);
  return Boolean(secret && giveaway.authorized(req, secret));
}

function isAdmin(req, env) {
  const secret = giveaway.adminSecret(env);
  return Boolean(secret && giveaway.authorized(req, secret));
}

function endsMs(claim) {
  return Number(claim.startedMs) + Number(claim.durationMs || CLAIM_MS);
}

function holdUntilMs(claim) {
  return endsMs(claim) + HOLD_MS;
}

function roleOf(round) {
  return round <= 0 ? "winner" : "reserve";
}

function publicMessage(row) {
  return {
    at: row.at,
    ts: row.ts,
    text: row.text,
  };
}

function publicRound(row) {
  if (!row) return null;
  return {
    round: row.round,
    role: roleOf(row.round),
    reserveIndex: row.round <= 0 ? 0 : row.round,
    platform: row.platform,
    handle: row.handle,
    displayName: row.displayName,
    status: row.status,
    startedAt: row.startedAt,
    confirmedText: row.confirmedText || null,
  };
}

function historyEntry(claim, status) {
  return {
    round: claim.round,
    key: claim.key,
    platform: claim.platform,
    userId: claim.userId,
    handle: claim.handle,
    displayName: claim.displayName,
    status: status || claim.status,
    startedAt: claim.startedAt,
    startedMs: claim.startedMs,
    endsMs: endsMs(claim),
    confirmedText: claim.confirmedText || null,
  };
}

async function readReveal(redis) {
  return giveaway.parseStored(await redis.command(["GET", giveaway.KEY.reveal]));
}

async function readSnapshot(redis) {
  return giveaway.parseStored(await redis.command(["GET", giveaway.KEY.snapshot]));
}

async function readClaim(redis) {
  return giveaway.parseStored(await redis.command(["GET", CLAIM_KEY]));
}

async function writeClaim(redis, claim) {
  await redis.command(["SET", CLAIM_KEY, JSON.stringify(claim)]);
}

async function personForKey(redis, snapshot, key) {
  const list = snapshot && snapshot.canonical ? JSON.parse(snapshot.canonical) : [];
  const row = list.find((item) => item.key === key);
  if (!row) return null;
  let userId = "";
  const raw = await redis.command(["HGET", giveaway.KEY.roster, key]);
  if (raw) {
    try {
      userId = JSON.parse(raw).userId || "";
    } catch (error) {
      userId = "";
    }
  }
  return {
    key: row.key,
    platform: row.platform,
    handle: row.handle,
    displayName: row.displayName,
    userId,
  };
}

function candidateKeys(reveal) {
  if (!reveal) return [];
  return [reveal.winnerKey].concat(reveal.reserveKeys || []);
}

async function startRound(redis, reveal, snapshot, round, now) {
  const keys = candidateKeys(reveal);
  if (round < 0 || round >= keys.length) {
    return giveaway.fail(409, "no_reserve", "Nu mai există rezerve de anunțat.");
  }
  const person = await personForKey(redis, snapshot, keys[round]);
  if (!person || !person.userId) {
    return giveaway.fail(409, "missing_account", "Nu găsesc contul persoanei anunțate.");
  }
  return {
    ok: true,
    claim: {
      round,
      key: person.key,
      platform: person.platform,
      userId: person.userId,
      handle: person.handle,
      displayName: person.displayName,
      startedMs: now,
      startedAt: new Date(now).toISOString(),
      durationMs: CLAIM_MS,
      status: "waiting",
      messages: [],
      confirmedMs: null,
      confirmedAt: null,
      confirmedText: null,
      confirmedMessageId: null,
      history: [],
    },
  };
}

function applyMessage(claim, entry, now) {
  const seen = new Set((claim.messages || []).map((row) => row.messageId).filter(Boolean));
  if (entry.messageId && seen.has(entry.messageId)) {
    return { claim, duplicate: true };
  }
  const row = {
    at: new Date(now).toISOString(),
    ts: entry.ts,
    text: entry.text,
    messageId: entry.messageId,
  };
  claim.messages = (claim.messages || []).concat(row).slice(-MAX_MESSAGES);
  if (claim.status === "waiting" || claim.status === "expired") {
    claim.status = "confirmed";
    claim.confirmedMs = now;
    claim.confirmedAt = row.at;
    claim.confirmedText = entry.text;
    claim.confirmedMessageId = entry.messageId || null;
  }
  return { claim, duplicate: false };
}

async function catchUp(redis, claim, reveal, snapshot, now) {
  if (!claim || !reveal || !snapshot) return { claim, changed: false };
  let current = claim;
  let changed = false;
  for (let step = 0; step < 12; step++) {
    if (current.status === "confirmed" || current.status === "exhausted") break;
    if (current.status === "waiting" && now < endsMs(current)) break;
    if (now < holdUntilMs(current)) {
      if (current.status !== "expired") {
        current.status = "expired";
        current.expiredAt = new Date(now).toISOString();
        changed = true;
      }
      break;
    }
    const history = (current.history || []).concat(historyEntry(current, "expired"));
    const nextRound = current.round + 1;
    if (nextRound >= candidateKeys(reveal).length) {
      current.status = "exhausted";
      current.history = history;
      current.exhaustedAt = new Date(now).toISOString();
      changed = true;
      break;
    }
    const started = await startRound(redis, reveal, snapshot, nextRound, holdUntilMs(current));
    if (!started.ok) {
      current.status = "exhausted";
      current.history = history;
      changed = true;
      break;
    }
    started.claim.history = history;
    current = started.claim;
    changed = true;
  }
  return { claim: current, changed };
}

async function syncClaim(redis, now) {
  return giveaway.withLock(redis, "claim", async () => {
    const reveal = await readReveal(redis);
    const snapshot = await readSnapshot(redis);
    let claim = await readClaim(redis);
    if (!claim) return null;
    const next = await catchUp(redis, claim, reveal, snapshot, now);
    if (next.changed) await writeClaim(redis, next.claim);
    return next.claim;
  });
}

async function ensureAnnounced(redis, now) {
  return giveaway.withLock(redis, "claim", async () => {
    const existing = await readClaim(redis);
    if (existing) return { ok: true, claim: existing, created: false };
    const reveal = await readReveal(redis);
    const snapshot = await readSnapshot(redis);
    if (!reveal || !snapshot) {
      return giveaway.fail(409, "conflict", "Extragerea nu a fost făcută încă.");
    }
    const started = await startRound(redis, reveal, snapshot, 0, now);
    if (!started.ok) return started;
    await writeClaim(redis, started.claim);
    return { ok: true, claim: started.claim, created: true };
  });
}

function publicClaim(claim, now, extras) {
  const view = {
    ok: true,
    configured: true,
    now: new Date(now).toISOString(),
    nowMs: now,
    durationMs: CLAIM_MS,
    revealed: Boolean(extras && extras.revealed),
    claim: null,
  };
  if (!claim) {
    view.phase = view.revealed ? "awaiting_announce" : "idle";
    return view;
  }
  const end = endsMs(claim);
  const remainingMs = claim.status === "waiting" ? Math.max(0, end - now) : 0;
  view.phase = claim.status;
  view.claim = {
    round: claim.round,
    role: roleOf(claim.round),
    reserveIndex: claim.round <= 0 ? 0 : claim.round,
    platform: claim.platform,
    handle: claim.handle,
    displayName: claim.displayName,
    status: claim.status,
    startedAt: claim.startedAt,
    startedMs: claim.startedMs,
    endsAt: new Date(end).toISOString(),
    endsMs: end,
    durationMs: claim.durationMs || CLAIM_MS,
    remainingMs,
    messages: (claim.messages || []).map(publicMessage),
    confirmedAt: claim.confirmedAt,
    confirmedText: claim.confirmedText,
    history: (claim.history || []).map(publicRound),
  };
  if (extras && extras.admin) {
    view.claim.userId = claim.userId;
    view.canAnnounce = false;
    view.canAdvance = claim.status !== "confirmed" && claim.status !== "exhausted" && extras.hasNext === true;
    view.canConfirm = claim.status === "waiting" || claim.status === "expired";
    view.hasNext = extras.hasNext === true;
    view.exhausted = claim.status === "exhausted";
  }
  if (extras && extras.watch) {
    view.watch = claim.status === "waiting" || claim.status === "expired"
      ? {
          platform: claim.platform,
          userId: claim.userId,
          startedMs: claim.startedMs,
          endsMs: end,
          status: claim.status,
        }
      : null;
  }
  return view;
}

async function loadPublic(redis, now, extras) {
  const reveal = await readReveal(redis);
  const claim = await syncClaim(redis, now);
  const keys = candidateKeys(reveal);
  const hasNext = Boolean(claim && claim.round + 1 < keys.length);
  return publicClaim(claim, now, {
    revealed: Boolean(reveal),
    admin: extras && extras.admin,
    watch: extras && extras.watch,
    hasNext,
  });
}

function validateChat(body, now) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return giveaway.fail(400, "bad_request", "Datele mesajului nu sunt valide.");
  }
  const platform = typeof body.platform === "string" ? body.platform.trim().toLowerCase() : "";
  if (platform !== "tiktok" && platform !== "youtube") {
    return giveaway.fail(400, "bad_request", "Platforma trebuie să fie tiktok sau youtube.");
  }
  const userId = giveaway.cleanId(body.userId, 128);
  const messageId = giveaway.cleanId(body.messageId, 160);
  const text = giveaway.cleanText(body.message || body.text, 300);
  if (!userId || !messageId) {
    return giveaway.fail(400, "bad_request", "userId și messageId sunt obligatorii.");
  }
  if (!text) return giveaway.fail(400, "bad_request", "Mesajul din chat lipsește.");
  const ts = giveaway.parseTime(body.ts);
  if (ts == null) return giveaway.fail(400, "bad_request", "Lipsește momentul mesajului.");
  if (ts > now + draw.CAMPAIGN.skewMs) {
    return giveaway.fail(400, "bad_request", "Momentul mesajului este în viitor.");
  }
  return {
    ok: true,
    entry: {
      platform,
      userId,
      messageId,
      text,
      ts,
      handle: giveaway.cleanText(body.handle, 80),
      displayName: giveaway.cleanText(body.displayName, 80),
    },
  };
}

function restorePrevious(claim, previous, entry, now) {
  const restored = {
    round: previous.round,
    key: previous.key,
    platform: previous.platform,
    userId: previous.userId,
    handle: previous.handle,
    displayName: previous.displayName,
    startedMs: previous.startedMs,
    startedAt: previous.startedAt,
    durationMs: CLAIM_MS,
    status: "waiting",
    messages: [],
    confirmedMs: null,
    confirmedAt: null,
    confirmedText: null,
    confirmedMessageId: null,
    history: (claim.history || []).slice(0, -1),
  };
  applyMessage(restored, entry, now);
  return restored;
}

async function handleClaim(req, res, overrides) {
  try {
    const env = giveaway.envOf(overrides);
    const verb = giveaway.method(req);
    const redis = await giveaway.redisOf(overrides);
    if (!redis.ok) {
      const body = giveaway.notConfigured(redis).body;
      body.configured = false;
      body.claim = null;
      giveaway.sendJson(res, 503, body);
      return;
    }
    const now = giveaway.nowOf(overrides);
    if (verb === "GET") {
      const view = await loadPublic(redis.client, now, {
        admin: isAdmin(req, env),
        watch: isIngest(req, env) || isAdmin(req, env),
      });
      giveaway.sendJson(res, 200, view);
      return;
    }
    if (verb !== "POST") {
      giveaway.sendJson(res, 405, { ok: false, error: "method", message: "Folosește GET sau POST." });
      return;
    }
    const denied = giveaway.requireAdmin(req, env);
    if (denied) {
      giveaway.sendJson(res, denied.status, denied.body);
      return;
    }
    let payload;
    try {
      payload = await giveaway.readJson(req);
    } catch (error) {
      giveaway.sendJson(res, 400, { ok: false, error: "bad_json", message: "JSON invalid." });
      return;
    }
    const action = payload && typeof payload.action === "string" ? payload.action.trim().toLowerCase() : "";
    const saved = await giveaway.withLock(redis.client, "claim", async () => {
      const reveal = await readReveal(redis.client);
      const snapshot = await readSnapshot(redis.client);
      if (!reveal || !snapshot) {
        return giveaway.fail(409, "conflict", "Extragerea nu a fost făcută încă.");
      }
      let claim = await readClaim(redis.client);
      if (claim) {
        const synced = await catchUp(redis.client, claim, reveal, snapshot, now);
        claim = synced.claim;
        if (synced.changed) await writeClaim(redis.client, claim);
      }

      if (action === "announce") {
        if (claim) return giveaway.result(200, { ok: true, status: "announced" });
        const started = await startRound(redis.client, reveal, snapshot, 0, now);
        if (!started.ok) return started;
        await writeClaim(redis.client, started.claim);
        return giveaway.result(200, { ok: true, status: "announced" });
      }

      if (action === "next") {
        if (!claim) return giveaway.fail(409, "conflict", "Anunță mai întâi câștigătorul.");
        if (payload.round != null && Number(payload.round) !== Number(claim.round)) {
          return giveaway.result(200, { ok: true, status: "unchanged" });
        }
        if (claim.status === "confirmed") {
          return giveaway.fail(409, "conflict", "Câștigătorul a răspuns deja în chat.");
        }
        if (claim.status === "exhausted") {
          return giveaway.fail(409, "no_reserve", "Nu mai sunt rezerve. Nimeni nu a confirmat în chat.");
        }
        const history = (claim.history || []).concat(historyEntry(claim, claim.status === "waiting" ? "skipped" : "expired"));
        const started = await startRound(redis.client, reveal, snapshot, claim.round + 1, now);
        if (!started.ok) {
          claim.status = "exhausted";
          claim.history = history;
          await writeClaim(redis.client, claim);
          return giveaway.fail(409, "no_reserve", "Nu mai sunt rezerve. Nimeni nu a confirmat în chat.");
        }
        started.claim.history = history;
        await writeClaim(redis.client, started.claim);
        return giveaway.result(200, { ok: true, status: "advanced" });
      }

      if (action === "confirm") {
        if (!claim) return giveaway.fail(409, "conflict", "Anunță mai întâi câștigătorul.");
        if (claim.status === "confirmed") {
          return giveaway.result(200, { ok: true, status: "confirmed" });
        }
        if (claim.status !== "waiting" && claim.status !== "expired") {
          return giveaway.fail(409, "expired", "Timpul a expirat. Treci la rezerva următoare.");
        }
        const text = giveaway.cleanText(payload && (payload.message || payload.text), 300);
        if (!text) return giveaway.fail(400, "bad_request", "Scrie mesajul văzut în chat.");
        applyMessage(claim, {
          text,
          ts: now,
          messageId: "admin-" + now,
        }, now);
        await writeClaim(redis.client, claim);
        return giveaway.result(200, { ok: true, status: "confirmed" });
      }

      return giveaway.fail(400, "bad_request", "Acțiunea trebuie să fie announce, next sau confirm.");
    });
    if (saved.status !== 200) {
      giveaway.sendJson(res, saved.status, saved.body);
      return;
    }
    const view = await loadPublic(redis.client, now, { admin: true, watch: true });
    giveaway.sendJson(res, 200, Object.assign(view, saved.body));
  } catch (error) {
    giveaway.sendJson(res, 502, { ok: false, error: "redis", message: "Confirmarea nu a putut fi procesată. Încearcă din nou." });
  }
}

async function handleClaimChat(req, res, overrides) {
  try {
    if (giveaway.method(req) !== "POST") {
      giveaway.sendJson(res, 405, { ok: false, error: "method", message: "Folosește POST." });
      return;
    }
    const env = giveaway.envOf(overrides);
    if (!ingestSecret(env)) {
      giveaway.sendJson(res, 503, {
        ok: false,
        configured: false,
        error: "not_configured",
        message: "Lipsește GIVEAWAY_INGEST_SECRET.",
      });
      return;
    }
    if (!isIngest(req, env)) {
      giveaway.sendJson(res, 401, { ok: false, error: "unauthorized", message: "Neautorizat." });
      return;
    }
    const redis = await giveaway.redisOf(overrides);
    if (!redis.ok) {
      const body = giveaway.notConfigured(redis).body;
      body.configured = false;
      giveaway.sendJson(res, 503, body);
      return;
    }
    let payload;
    try {
      payload = await giveaway.readJson(req);
    } catch (error) {
      const status = error && error.status === 413 ? 413 : 400;
      giveaway.sendJson(res, status, { ok: false, error: status === 413 ? "too_large" : "bad_json", message: "JSON invalid." });
      return;
    }
    const now = giveaway.nowOf(overrides);
    const parsed = validateChat(payload, now);
    if (!parsed.ok) {
      giveaway.sendJson(res, parsed.status, parsed.body);
      return;
    }
    const saved = await giveaway.withLock(redis.client, "claim", async () => {
      const reveal = await readReveal(redis.client);
      const snapshot = await readSnapshot(redis.client);
      let claim = await readClaim(redis.client);
      if (!claim) return giveaway.fail(409, "idle", "Nu există un anunț activ.");
      const synced = await catchUp(redis.client, claim, reveal, snapshot, now);
      claim = synced.claim;
      if (synced.changed) await writeClaim(redis.client, claim);

      const currentMatch = claim.platform === parsed.entry.platform && claim.userId === parsed.entry.userId;
      if (currentMatch) {
        const start = claim.startedMs - SKEW_MS;
        const end = endsMs(claim);
        if (parsed.entry.ts < start || parsed.entry.ts > end) {
          return giveaway.fail(403, "window", "Mesajul este în afara celor 3 minute.");
        }
        if (claim.status === "exhausted") {
          return giveaway.fail(403, "expired", "Timpul a expirat.");
        }
        if (claim.status === "expired" && now > end + GRACE_MS) {
          return giveaway.fail(403, "expired", "Timpul a expirat.");
        }
        if (claim.status !== "waiting" && claim.status !== "expired" && claim.status !== "confirmed") {
          return giveaway.fail(409, "closed", "Fereastra de confirmare este închisă.");
        }
        const applied = applyMessage(claim, parsed.entry, now);
        await writeClaim(redis.client, claim);
        return giveaway.result(applied.duplicate ? 200 : 201, {
          ok: true,
          status: applied.duplicate ? "duplicate" : (claim.status === "confirmed" ? "confirmed" : "stored"),
        });
      }

      const previous = (claim.history || [])[claim.history.length - 1];
      if (
        previous
        && previous.status === "expired"
        && previous.platform === parsed.entry.platform
        && previous.userId === parsed.entry.userId
        && parsed.entry.ts >= previous.startedMs - SKEW_MS
        && parsed.entry.ts <= previous.endsMs
        && now <= previous.endsMs + GRACE_MS
        && claim.status === "waiting"
      ) {
        const restored = restorePrevious(claim, previous, parsed.entry, now);
        await writeClaim(redis.client, restored);
        return giveaway.result(201, { ok: true, status: "confirmed" });
      }

      return giveaway.fail(403, "mismatch", "Mesajul nu vine de pe contul anunțat.");
    });
    giveaway.sendJson(res, saved.status, saved.body);
  } catch (error) {
    giveaway.sendJson(res, 502, { ok: false, error: "redis", message: "Mesajul nu a putut fi salvat. Încearcă din nou." });
  }
}

module.exports = {
  CLAIM_MS,
  HOLD_MS,
  GRACE_MS,
  CLAIM_KEY,
  handleClaim,
  handleClaimChat,
  ensureAnnounced,
  publicClaim,
};
