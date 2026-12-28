(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GiveawayWheelPage = api;
  const hasScroll = typeof document !== "undefined" && document.getElementById && document.getElementById("gw-scroll");
  if (hasScroll) api.start();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const LIVE_MS = 20000;
  const STATE_MS = 1500;
  const CLAIM_MS = 1000;
  const WAITING_NOTE = "Așteptăm extragerea din 24 decembrie, ora 20:00 (Europa/București).";
  const OPEN_NOTE = "Lista live de acum, cu toți participanții eligibili. Cine are mai multe intrări are mai multe șanse. Se actualizează singură cât timp înscrierile sunt deschise. Animația pornește doar la extragere.";
  const IDLE_NOTE = "Lista live de acum, cu toți participanții eligibili. Cine are mai multe intrări are mai multe șanse. Înscrierile nu sunt deschise acum. Animația pornește doar la extragere.";
  const EMPTY_NOTE = "Lista live e goală momentan. Când intră lume, numele apar aici.";
  const SHOW_NOTE = "Animația e doar de spectacol. Numele de pe ecran e rezultatul.";
  const RANK_LIMIT_SEARCH = 8;

  function livePeople(rosterData) {
    const rows = rosterData && Array.isArray(rosterData.roster) ? rosterData.roster : [];
    const people = [];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row || typeof row !== "object") continue;
      const entries = Number(row.entries);
      if (!Number.isInteger(entries) || entries <= 0) continue;
      if (!row.handle) continue;
      people.push({
        platform: row.platform || "",
        handle: row.handle,
        displayName: row.displayName || "",
        entries: entries,
      });
    }
    return people;
  }

  function plan(drawData, rosterData) {
    const unavailable = !drawData || drawData.configured === false;
    const list = drawData && drawData.snapshot && Array.isArray(drawData.snapshot.list) ? drawData.snapshot.list : null;
    const winner = drawData && drawData.result && drawData.result.winner;
    if (list) {
      return { mode: "snapshot", spin: Boolean(winner), poll: !winner, people: list };
    }
    if (unavailable || (rosterData && rosterData.configured === false)) {
      return { mode: "waiting", spin: false, poll: true, people: [] };
    }
    return {
      mode: "live",
      spin: false,
      poll: true,
      people: livePeople(rosterData),
    };
  }

  function drawIdOf(drawData) {
    const result = drawData && drawData.result;
    if (!result || !result.winner) return "";
    const hash = (drawData.snapshot && drawData.snapshot.hash) || result.snapshotHash || "";
    return String(result.at || "") + ":" + String(hash) + ":" + String(result.winner.key || result.winner.handle || "");
  }

  function liveNote(view, rosterData) {
    if (!view.people.length) return EMPTY_NOTE;
    if (rosterData && rosterData.open) return OPEN_NOTE;
    return IDLE_NOTE;
  }

  function start() {
  const canvas = document.getElementById("gw-scroll");
  const fx = document.getElementById("gw-fx");
  const stage = document.getElementById("gw-stage");
  const kicker = document.getElementById("gw-stage-kicker");
  const note = document.getElementById("gw-draw-note");
  const result = document.getElementById("gw-result");
  const claimBox = document.getElementById("gw-claim");
  const claimLead = document.getElementById("gw-claim-lead");
  const claimWho = document.getElementById("gw-claim-who");
  const claimTimer = document.getElementById("gw-claim-timer");
  const claimState = document.getElementById("gw-claim-state");
  const claimOk = document.getElementById("gw-claim-ok");
  const claimQuote = document.getElementById("gw-claim-quote");
  const claimLog = document.getElementById("gw-claim-log");
  const claimHistory = document.getElementById("gw-claim-history");
  const alertEl = document.getElementById("gw-alert");
  const commitEl = document.getElementById("gw-commit");
  const snapshotEl = document.getElementById("gw-snapshot");
  const checkEl = document.getElementById("gw-check");
  const seedEl = document.getElementById("gw-draw-code");
  const reel = document.getElementById("gw-reel");
  const rankList = document.getElementById("gw-rank-list");
  const rankSearch = document.getElementById("gw-rank-search");
  const rankQuery = document.getElementById("gw-rank-q");
  const rankStatus = document.getElementById("gw-rank-status");
  const rankPeopleEl = document.getElementById("gw-rank-people");
  const rankEntriesEl = document.getElementById("gw-rank-entries");
  let spinToken = 0;
  let pollTimer = 0;
  let stateTimer = 0;
  let claimTimerId = 0;
  let claimTickId = 0;
  let ticking = false;
  let watching = false;
  let seen = false;
  let resultShown = false;
  let shownDrawId = "";
  let lastFrozen = false;
  let claimView = null;
  let clockOffset = 0;
  let ranked = [];
  let rankFilter = "";
  let viewState = {
    items: [],
    offset: 0,
    locked: false,
    spinning: false,
    winner: null,
  };
  let particles = [];
  let fxFrame = 0;

  function scrollApi() {
    return window.GiveawayScroll;
  }

  function platformLabel(id) {
    if (id === "tiktok") return "TikTok";
    if (id === "youtube") return "YouTube";
    return id || "";
  }

  function setText(el, text) {
    if (el) el.textContent = text;
  }

  function formatNumber(value) {
    if (value == null || Number.isNaN(Number(value))) return "–";
    return new Intl.NumberFormat("ro-RO").format(value);
  }

  function showAlert(message) {
    if (!alertEl) return;
    alertEl.hidden = !message;
    alertEl.textContent = message || "";
  }

  function showReel(text, locked) {
    if (!reel) return;
    reel.hidden = !text;
    reel.textContent = text || "";
    reel.classList.toggle("is-winner", Boolean(locked));
    reel.classList.toggle("is-live", Boolean(text) && !locked);
  }

  function setKicker(text) {
    setText(kicker, text);
  }

  function fitCanvas(target) {
    if (!target) return { width: 0, height: 0, dpr: 1 };
    const cssW = Math.max(target.clientWidth || 360, 260);
    const cssH = Math.max(target.clientHeight || 420, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    if (target.width !== pxW || target.height !== pxH) {
      target.width = pxW;
      target.height = pxH;
    }
    return { width: pxW, height: pxH, cssW: cssW, cssH: cssH, dpr: dpr };
  }

  function itemSize(cssH) {
    return Math.max(54, Math.min(86, cssH / 6.4));
  }

  function drawName(ctx, person, x, y, size, alpha, highlight) {
    const handle = "@" + String(person.handle || "").replace(/^@+/, "");
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = highlight ? "#ffe38a" : "#f6f3e9";
    ctx.shadowColor = highlight ? "#ffd34f88" : "transparent";
    ctx.shadowBlur = highlight ? 18 : 0;
    ctx.font = (highlight ? "800 italic " : "700 italic ") + Math.round(size) + "px 'Barlow Condensed', Impact, sans-serif";
    const maxWidth = ctx.canvas.width * 0.78;
    let label = handle;
    while (label.length > 3 && ctx.measureText(label).width > maxWidth) {
      label = label.slice(0, -2) + "…";
    }
    ctx.fillText(label, x, y);
    ctx.restore();
  }

  function paint() {
    if (!canvas) return;
    const metrics = fitCanvas(canvas);
    if (fx) fitCanvas(fx);
    const ctx = canvas.getContext("2d");
    const w = metrics.width;
    const h = metrics.height;
    ctx.clearRect(0, 0, w, h);
    const items = viewState.items;
    const size = itemSize(metrics.cssH) * metrics.dpr;
    const cx = w / 2;
    const cy = h / 2;
    if (!items.length) {
      ctx.fillStyle = "#ffd34f";
      ctx.font = "800 italic " + Math.round(h / 11) + "px 'Barlow Condensed', Impact, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("GTA 6", cx, cy);
      return;
    }
    const offset = viewState.offset;
    const first = Math.floor(offset / size) - 4;
    const last = Math.ceil(offset / size) + 4;
    for (let index = first; index <= last; index++) {
      if (index < 0 || index >= items.length) continue;
      const y = cy + (index * size - offset);
      const dist = Math.abs(y - cy) / size;
      if (dist > 4.2) continue;
      const alpha = viewState.locked ? Math.max(0.08, 0.42 - dist * 0.08) : Math.max(0.12, 1 - dist * 0.28);
      const scale = Math.max(0.62, 1.08 - dist * 0.12);
      const highlight = dist < 0.48;
      drawName(
        ctx,
        items[index],
        cx,
        y,
        (metrics.cssH / 15) * scale * metrics.dpr * (highlight ? 1.12 : 1),
        highlight ? 1 : alpha,
        highlight
      );
    }
    const fade = ctx.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, "rgba(8,10,11,0.92)");
    fade.addColorStop(0.18, "rgba(8,10,11,0)");
    fade.addColorStop(0.82, "rgba(8,10,11,0)");
    fade.addColorStop(1, "rgba(8,10,11,0.92)");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  }

  function currentPerson() {
    const items = viewState.items;
    if (!items.length) return null;
    const metrics = fitCanvas(canvas);
    const size = itemSize(metrics.cssH) * metrics.dpr;
    const index = scrollApi().indexAtOffset(viewState.offset, size, items.length);
    return items[index] || null;
  }

  function idleReel(people) {
    const api = scrollApi();
    const reelData = api.buildReel(people, null, { loops: 1, random: api.mulberry32(20261224) });
    viewState.items = reelData.items;
    viewState.locked = false;
    viewState.spinning = false;
    viewState.winner = null;
    const metrics = fitCanvas(canvas);
    const size = itemSize(metrics.cssH) * metrics.dpr;
    const mid = Math.max(0, Math.floor(reelData.items.length / 2));
    viewState.offset = api.offsetForIndex(mid, size);
    if (stage) {
      stage.classList.remove("is-winner", "is-spinning");
    }
    setKicker(people.length ? "Lista eligibilă" : "Extragere");
    showReel(people.length ? "GTA 6" : "GTA 6", false);
    paint();
  }

  function stopFx() {
    if (fxFrame) {
      cancelAnimationFrame(fxFrame);
      fxFrame = 0;
    }
    particles = [];
    if (fx) {
      const ctx = fx.getContext("2d");
      ctx.clearRect(0, 0, fx.width, fx.height);
    }
  }

  function spawnParticles() {
    const metrics = fitCanvas(fx || canvas);
    particles = [];
    const count = 56;
    for (let i = 0; i < count; i++) {
      particles.push({
        x: metrics.width * (0.18 + Math.random() * 0.64),
        y: metrics.height * (0.38 + Math.random() * 0.18),
        vx: (Math.random() - 0.5) * 2.4 * metrics.dpr,
        vy: (-1.6 - Math.random() * 2.8) * metrics.dpr,
        life: 1,
        size: (1.4 + Math.random() * 2.8) * metrics.dpr,
        hue: Math.random() > 0.25 ? "gold" : "cream",
      });
    }
  }

  function tickFx() {
    if (!fx) return;
    const ctx = fx.getContext("2d");
    ctx.clearRect(0, 0, fx.width, fx.height);
    let alive = false;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.045 * (window.devicePixelRatio || 1);
      p.life -= 0.012;
      if (p.life <= 0) continue;
      alive = true;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.hue === "gold" ? "#ffd34f" : "#f6f3e9";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (alive) fxFrame = requestAnimationFrame(tickFx);
    else fxFrame = 0;
  }

  function revealWinner(person) {
    viewState.locked = true;
    viewState.spinning = false;
    viewState.winner = person;
    if (stage) {
      stage.classList.remove("is-spinning");
      stage.classList.add("is-winner");
    }
    setKicker("Câștigător");
    showReel("@" + String(person.handle || "").replace(/^@+/, ""), true);
    paint();
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce) {
      spawnParticles();
      if (!fxFrame) fxFrame = requestAnimationFrame(tickFx);
    }
  }

  function spinToWinner(people, winner, onFrame, onDone) {
    const api = scrollApi();
    const token = ++spinToken;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reelData = api.buildReel(people, winner, { loops: people.length > 80 ? 4 : 10 });
    viewState.items = reelData.items;
    viewState.winner = reelData.winner;
    viewState.locked = false;
    const metrics = fitCanvas(canvas);
    const size = itemSize(metrics.cssH) * metrics.dpr;
    const target = api.offsetForIndex(reelData.landIndex, size);
    if (!reelData.winner || reduce) {
      viewState.offset = target;
      viewState.spinning = false;
      if (reelData.winner) onFrame(reelData.winner);
      onDone(reelData.winner);
      return;
    }
    viewState.spinning = true;
    viewState.offset = 0;
    if (stage) {
      stage.classList.remove("is-winner");
      stage.classList.add("is-spinning");
    }
    setKicker("Se aleg numele");
    const duration = 7600;
    const started = performance.now();
    function frame(now) {
      if (token !== spinToken) return;
      const t = Math.min(1, (now - started) / duration);
      const eased = api.scrollEase(t);
      viewState.offset = target * eased;
      paint();
      const under = currentPerson();
      if (under) onFrame(under);
      if (t < 1) requestAnimationFrame(frame);
      else {
        viewState.offset = target;
        onDone(reelData.winner);
      }
    }
    requestAnimationFrame(frame);
  }

  function addRow(term, value) {
    const row = document.createElement("div");
    row.className = "spec";
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    row.append(dt, dd);
    result.append(row);
  }

  function personLine(person, entries) {
    const count = entries == null ? person.entries || person.weight : entries;
    return "@" + person.handle + " · " + platformLabel(person.platform) + (count ? " · " + count + (count === 1 ? " intrare" : " intrări") : "");
  }

  function renderRank() {
    if (!rankList) return;
    const api = scrollApi();
    const filtered = ranked.filter((row) => api.matchesQuery(row, rankFilter));
    rankList.replaceChildren();
    if (rankPeopleEl) rankPeopleEl.textContent = formatNumber(ranked.length || null);
    if (rankEntriesEl) {
      const total = ranked.reduce((sum, row) => sum + row.entries, 0);
      rankEntriesEl.textContent = formatNumber(ranked.length ? total : null);
    }
    if (rankSearch) rankSearch.hidden = ranked.length < RANK_LIMIT_SEARCH;
    if (!ranked.length) {
      if (rankStatus) rankStatus.textContent = "Încă nu există intrări.";
      return;
    }
    if (!filtered.length) {
      if (rankStatus) rankStatus.textContent = "Niciun nume pentru căutarea asta.";
      return;
    }
    if (rankStatus) rankStatus.textContent = "";
    const list = document.createElement("ol");
    list.className = "gw-rank-rows";
    filtered.forEach((row) => {
      const item = document.createElement("li");
      item.className = "gw-rank-row" + (row.rank <= 3 ? " is-top is-top-" + row.rank : "");
      const place = document.createElement("span");
      place.className = "gw-rank-place";
      place.textContent = String(row.rank).padStart(2, "0");
      const avatar = document.createElement("span");
      avatar.className = "gw-rank-avatar";
      if (row.picture) {
        const img = document.createElement("img");
        img.src = row.picture;
        img.alt = "";
        img.width = 40;
        img.height = 40;
        avatar.append(img);
      } else {
        avatar.textContent = String(row.handle || "?").replace(/^@+/, "").charAt(0).toUpperCase();
      }
      const who = document.createElement("span");
      who.className = "gw-rank-who";
      const name = document.createElement("b");
      name.textContent = "@" + String(row.handle || "").replace(/^@+/, "");
      who.append(name);
      const meta = document.createElement("small");
      const nick = String(row.displayName || "");
      const bits = [platformLabel(row.platform)];
      if (nick && nick.toLowerCase() !== String(row.handle || "").toLowerCase() && nick.toLowerCase() !== ("@" + row.handle).toLowerCase()) {
        bits.push(nick);
      }
      meta.textContent = bits.join(" · ");
      who.append(meta);
      const stats = document.createElement("span");
      stats.className = "gw-rank-stats";
      const entries = document.createElement("strong");
      entries.textContent = formatNumber(row.entries);
      const chance = document.createElement("em");
      chance.textContent = api.formatChance(row.chance);
      stats.append(entries, chance);
      item.append(place, avatar, who, stats);
      list.append(item);
    });
    rankList.append(list);
  }

  function setRanked(people) {
    ranked = scrollApi().rankPeople(people);
    renderRank();
  }

  function formatRemain(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return minutes + ":" + String(seconds).padStart(2, "0");
  }

  function formatChatTime(value) {
    const ms = typeof value === "number" ? value : Date.parse(value);
    if (!Number.isFinite(ms)) return "";
    return new Intl.DateTimeFormat("ro-RO", {
      timeZone: "Europe/Bucharest",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(ms));
  }

  function claimPerson(claim) {
    if (!claim) return "";
    const handle = "@" + String(claim.handle || "").replace(/^@+/, "");
    const role = claim.role === "reserve" ? "Rezerva " + claim.reserveIndex : "Câștigător";
    return role + ": " + handle + " · " + platformLabel(claim.platform);
  }

  function remainingOf(claim) {
    if (!claim || claim.status !== "waiting") return 0;
    return Math.max(0, Number(claim.endsMs) - (Date.now() + clockOffset));
  }

  function stopClaimTick() {
    if (claimTickId) {
      window.clearInterval(claimTickId);
      claimTickId = 0;
    }
  }

  function paintClaimTimer() {
    if (!claimView || !claimView.claim || !claimTimer) return;
    const claim = claimView.claim;
    if (claim.status !== "waiting") return;
    const left = remainingOf(claim);
    claimTimer.textContent = formatRemain(left);
    if (left <= 0) {
      claimTimer.hidden = true;
      if (claimState) {
        claimState.hidden = false;
        claimState.textContent = "Timpul a expirat";
        claimState.className = "gw-claim-state is-expired";
      }
    }
  }

  function renderClaim(data) {
    claimView = data;
    if (data && typeof data.nowMs === "number") clockOffset = data.nowMs - Date.now();
    if (!claimBox) return;
    const revealed = Boolean(data && data.revealed);
    const claim = data && data.claim;
    if (!revealed && !claim) {
      claimBox.hidden = true;
      stopClaimTick();
      return;
    }
    claimBox.hidden = false;
    if (claimWho) claimWho.textContent = claim ? claimPerson(claim) : "";
    if (claimHistory) claimHistory.replaceChildren();
    if (claimLog) claimLog.replaceChildren();
    const history = claim && Array.isArray(claim.history) ? claim.history : [];
    history.forEach((row) => {
      if (!claimHistory) return;
      const item = document.createElement("li");
      const role = row.role === "reserve" ? "Rezerva " + row.reserveIndex : "Câștigător";
      item.textContent = role + " @" + String(row.handle || "").replace(/^@+/, "") + " · Timpul a expirat";
      claimHistory.append(item);
    });
    if (claimOk) claimOk.hidden = true;
    if (claimQuote) {
      claimQuote.hidden = true;
      claimQuote.textContent = "";
    }
    if (!claim) {
      if (claimLead) claimLead.textContent = "Câștigătorul a fost extras. Cele 3 minute pornesc imediat.";
      if (claimTimer) claimTimer.hidden = true;
      if (claimState) {
        claimState.hidden = false;
        claimState.textContent = "Pregătim confirmarea în chat.";
        claimState.className = "gw-claim-state";
      }
      stopClaimTick();
      return;
    }
    if (claim.role === "reserve") {
      if (claimLead) {
        claimLead.textContent = "Rezerva " + claim.reserveIndex + " a fost anunțată. Are 3 minute să scrie în chat, de pe contul extras.";
      }
    } else if (claimLead) {
      claimLead.textContent = "Câștigătorul are 3 minute să scrie în chat, de pe contul extras.";
    }
    const messages = Array.isArray(claim.messages) ? claim.messages : [];
    messages.forEach((row) => {
      if (!claimLog) return;
      const item = document.createElement("li");
      const time = document.createElement("time");
      time.dateTime = row.at || "";
      time.textContent = formatChatTime(row.ts || row.at);
      const text = document.createElement("span");
      text.textContent = row.text || "";
      item.append(time, text);
      claimLog.append(item);
    });
    if (claim.status === "confirmed") {
      if (claimTimer) claimTimer.hidden = true;
      if (claimState) claimState.hidden = true;
      if (claimOk) claimOk.hidden = false;
      if (claimQuote) {
        claimQuote.hidden = !claim.confirmedText;
        claimQuote.textContent = claim.confirmedText || "";
      }
      stopClaimTick();
      return;
    }
    if (claim.status === "exhausted") {
      if (claimTimer) claimTimer.hidden = true;
      if (claimWho) claimWho.textContent = "";
      if (claimState) {
        claimState.hidden = false;
        claimState.textContent = "Timpul a expirat pentru toate rezervele.";
        claimState.className = "gw-claim-state is-expired";
      }
      stopClaimTick();
      return;
    }
    if (claim.status === "expired" || remainingOf(claim) <= 0) {
      if (claimTimer) claimTimer.hidden = true;
      if (claimState) {
        claimState.hidden = false;
        claimState.textContent = "Timpul a expirat";
        claimState.className = "gw-claim-state is-expired";
      }
      return;
    }
    if (claimTimer) {
      claimTimer.hidden = false;
      claimTimer.textContent = formatRemain(remainingOf(claim));
    }
    if (claimState) {
      claimState.hidden = false;
      claimState.textContent = messages.length ? "Mesaje de pe contul anunțat" : "Așteptăm mesajul din chat…";
      claimState.className = "gw-claim-state";
    }
    if (!claimTickId) claimTickId = window.setInterval(paintClaimTimer, 250);
  }

  function renderResult(data) {
    const list = data && data.snapshot && data.snapshot.list;
    const winner = data && data.result && data.result.winner;
    setRanked(list || []);
    if (!winner) {
      result.replaceChildren();
      addRow("Câștigător", "Încă nu este extras.");
      idleReel(list || []);
      showReel("GTA 6", false);
      if (list) setText(note, WAITING_NOTE);
      resultShown = false;
      shownDrawId = "";
      renderClaim(null);
      return;
    }
    const nextId = drawIdOf(data);
    if (resultShown && (!nextId || nextId === shownDrawId)) return;
    resultShown = true;
    shownDrawId = nextId;
    result.replaceChildren();
    addRow("Câștigător", personLine(winner, winner.entries || winner.weight));
    (data.result.reserves || []).forEach((reserve, index) => {
      addRow("Rezerva " + (index + 1), personLine(reserve, reserve.entries || reserve.weight));
    });
    setText(note, SHOW_NOTE);
    spinToWinner(list || [], winner, (under) => {
      showReel("@" + under.handle, false);
    }, (landed) => {
      revealWinner(landed || winner);
    });
  }

  async function verify(data) {
    const math = window.GiveawayDraw;
    const list = data && data.snapshot && data.snapshot.list;
    if (!math || !list) {
      setText(checkEl, "Se verifică după extragere.");
      return;
    }
    try {
      const canonical = math.canonicalJson(list);
      const hash = await math.sha256Hex(canonical);
      if (hash !== data.snapshot.hash) {
        setText(checkEl, "Hash-ul listei nu se potrivește cu lista publică.");
        return;
      }
      if (!data.result || !data.result.seed) {
        setText(checkEl, "Lista închisă se potrivește. Rezultatul apare la extragere.");
        return;
      }
      const reserveCount = Number.isInteger(data.result.reserveCount) ? data.result.reserveCount : math.CAMPAIGN.reserves;
      const drawn = await math.drawWinners(list, data.result.seed, hash, reserveCount);
      if (!drawn.picks[0] || drawn.picks[0].key !== data.result.winner.key) {
        setText(checkEl, "Recalcularea din browser nu se potrivește cu rezultatul publicat.");
        return;
      }
      setText(checkEl, "Verificat în acest browser: același câștigător.");
    } catch (error) {
      setText(checkEl, "Verificarea locală nu a putut fi făcută. Rezultatul de pe server rămâne cel oficial.");
    }
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = 0;
    }
  }

  function stopStatePoll() {
    if (stateTimer) {
      window.clearTimeout(stateTimer);
      stateTimer = 0;
    }
  }

  function stopClaimPoll() {
    if (claimTimerId) {
      window.clearTimeout(claimTimerId);
      claimTimerId = 0;
    }
  }

  function schedulePoll() {
    if (pollTimer) return;
    pollTimer = window.setTimeout(() => {
      pollTimer = 0;
      load();
    }, LIVE_MS);
  }

  function scheduleStatePoll() {
    if (stateTimer || resultShown) return;
    stateTimer = window.setTimeout(() => {
      stateTimer = 0;
      watchDraw();
    }, STATE_MS);
  }

  function scheduleClaimPoll() {
    if (claimTimerId) return;
    claimTimerId = window.setTimeout(() => {
      claimTimerId = 0;
      loadClaim();
    }, CLAIM_MS);
  }

  async function loadClaim() {
    try {
      const claimResult = await readJson("/api/giveaway/claim", "no-store");
      if (claimResult.data && claimResult.data.ok !== false) renderClaim(claimResult.data);
    } catch (error) {
      /* Keep the last timer on screen if a poll fails. */
    }
    const status = claimView && claimView.claim && claimView.claim.status;
    if (status === "confirmed" || status === "exhausted") {
      stopClaimPoll();
      return;
    }
    scheduleClaimPoll();
  }

  function renderLive(view, rosterData) {
    idleReel(view.people);
    setRanked(view.people);
    result.replaceChildren();
    addRow("Câștigător", "Încă nu este extras.");
    setText(note, liveNote(view, rosterData));
    renderClaim(null);
  }

  async function readJson(url, cacheMode) {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: cacheMode || "no-store",
    });
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { response: response, data: data };
  }

  async function load() {
    if (ticking) return;
    ticking = true;
    let keepPolling = false;
    try {
      const drawResult = await readJson("/api/giveaway/draw?full=1", "no-store");
      const drawData = drawResult.data || {};
      const early = plan(drawData, null);
      let rosterData = null;
      if (early.mode !== "snapshot") {
        const rosterResult = await readJson("/api/giveaway/roster", "default");
        rosterData = rosterResult.data;
        if (rosterResult.response.status === 503 && early.mode === "waiting") {
          rosterData = { configured: false, roster: [] };
        }
      }
      const view = plan(drawData, rosterData);
      if (drawResult.response.status === 503 || drawData.configured === false) {
        stopPolling();
        showAlert("Rezultatul nu e gata încă. Revino pe 24 decembrie, la extragere.");
        setText(commitEl, "Încă nu e publicat.");
        setText(snapshotEl, "Încă nu e înghețată.");
        idleReel([]);
        setRanked([]);
        result.replaceChildren();
        addRow("Câștigător", "Încă nu e extras.");
        renderClaim(null);
        keepPolling = true;
        return;
      }
      showAlert("");
      setText(commitEl, drawData.commit && drawData.commit.hash ? drawData.commit.hash : "Încă nu e publicată.");
      setText(snapshotEl, drawData.snapshot && drawData.snapshot.hash ? drawData.snapshot.hash : "Lista nu e închisă.");
      setText(seedEl, drawData.result && drawData.result.seed ? drawData.result.seed : "Ascuns până la extragere.");
      if (view.mode === "snapshot") {
        seen = true;
        lastFrozen = true;
        renderResult(drawData);
        verify(drawData);
        if (drawData.result && drawData.result.winner) {
          stopPolling();
          stopStatePoll();
          loadClaim();
          return;
        }
        keepPolling = view.poll;
        return;
      }
      if (seen && (!rosterData || rosterData.ok === false)) {
        keepPolling = true;
        return;
      }
      lastFrozen = Boolean(rosterData && rosterData.frozen);
      renderLive(view, rosterData);
      seen = true;
      keepPolling = Boolean(rosterData && rosterData.open);
    } catch (error) {
      if (!seen) {
        showAlert("Extragerea nu poate fi citită acum. Reîncarcă pagina.");
        idleReel([]);
      }
      keepPolling = true;
    } finally {
      ticking = false;
      if (keepPolling) schedulePoll();
      else stopPolling();
      if (!resultShown) scheduleStatePoll();
      else stopStatePoll();
    }
  }

  async function watchDraw() {
    if (resultShown || watching) return;
    watching = true;
    try {
      if (document.hidden) return;
      const stateResult = await readJson("/api/giveaway/state", "no-store");
      const state = stateResult.data || {};
      if (state.revealed || (state.frozen && !lastFrozen) || (state.snapshot && !lastFrozen)) {
        await load();
        return;
      }
    } catch (error) {
      /* Keep waiting; the next poll retries after a network blip. */
    } finally {
      watching = false;
      if (!resultShown) scheduleStatePoll();
      else stopStatePoll();
    }
  }

  function finishDemo(pack, drawn) {
    revealWinner(drawn.winner);
    result.replaceChildren();
    addRow("Câștigător", personLine(drawn.winner, drawn.winner.weight));
    drawn.reservePicks.forEach((reserve, index) => {
      addRow("Rezerva " + (index + 1), personLine(reserve, reserve.weight));
    });
    setText(note, "Gata simularea. Câștigătorul și rezervele sunt mai jos.");
    verify({
      snapshot: { list: pack.list, hash: pack.snapshotHash },
      result: {
        seed: drawn.seed,
        reserveCount: pack.reserves,
        winner: { key: drawn.winner.key },
      },
    });
  }

  async function playDemoDraw(demo, pack, seed, button) {
    if (resultShown) return;
    resultShown = true;
    shownDrawId = seed;
    stopFx();
    let drawn;
    try {
      drawn = await demo.drawWith(window.GiveawayDraw, pack, seed);
    } catch (error) {
      resultShown = false;
      shownDrawId = "";
      return;
    }
    setText(commitEl, drawn.commitHash);
    setText(seedEl, drawn.seed);
    setText(note, "Numele trec pe ecran. Câștigătorul e deja ales de tragerea de test.");
    showReel("", false);
    stopStatePoll();
    spinToWinner(pack.list, drawn.winner, (under) => {
      showReel("@" + under.handle, false);
    }, () => {
      finishDemo(pack, drawn);
      if (button) {
        button.disabled = false;
        button.textContent = "Simularea s-a încheiat";
      }
    });
  }

  async function watchDemoDraw(demo, pack, button) {
    if (resultShown || watching) return;
    watching = true;
    try {
      if (document.hidden) return;
      const stored = demo.readDemoDraw();
      if (stored && stored.seed) {
        await playDemoDraw(demo, pack, stored.seed, button);
        return;
      }
    } catch (error) {
      /* Keep waiting for the admin demo draw. */
    } finally {
      watching = false;
      if (!resultShown) scheduleStatePollDemo(demo, pack, button);
      else stopStatePoll();
    }
  }

  function scheduleStatePollDemo(demo, pack, button) {
    if (stateTimer || resultShown) return;
    stateTimer = window.setTimeout(() => {
      stateTimer = 0;
      watchDemoDraw(demo, pack, button);
    }, STATE_MS);
  }

  async function runDemo() {
    const demo = window.GiveawayDemo;
    const count = demo.demoCount(window.location.search);
    const pinned = demo.demoSeed(window.location.search);
    const pack = await demo.prepare(window.GiveawayDraw, count);
    showAlert(pack.banner);
    const people = document.getElementById("gw-demo-people");
    const entries = document.getElementById("gw-demo-entries");
    const totals = document.getElementById("gw-demo-totals");
    const actions = document.getElementById("gw-demo-actions");
    if (people) people.textContent = String(pack.participants);
    if (entries) entries.textContent = String(pack.entries);
    if (totals) totals.hidden = false;
    if (actions) actions.hidden = false;
    setText(commitEl, pinned ? await window.GiveawayDraw.sha256Hex(pinned) : "Se calculează la extragerea din admin.");
    setText(snapshotEl, pack.snapshotHash);
    setText(seedEl, pinned ? pinned : "Apare după extragerea din admin.");
    setText(note, "Simulare. Așteptăm „Extrage câștigătorul” din admin. Roata pornește singură, fără refresh.");
    if (pinned) setText(note, "Simulare. Adresa reia același rezultat după extragerea din admin.");
    result.replaceChildren();
    addRow("Câștigător", "Încă nu este extras.");
    const query = demo.demoQuery(window.location.search);
    const back = document.querySelector('a.back[href="/giveaway/"], a.back[href^="/giveaway/?"]');
    if (back) back.href = "/giveaway/?" + query;
    idleReel(pack.list);
    setRanked(pack.list);
    const button = document.getElementById("gw-demo-start");
    if (button) {
      button.textContent = "Așteaptă extragerea din admin";
      button.disabled = true;
      button.addEventListener("click", async () => {
        if (button.disabled || resultShown) return;
        const seed = pinned || demo.randomSeed();
        demo.writeDemoDraw({ seed: seed, drawId: seed });
        await playDemoDraw(demo, pack, seed, button);
      });
    }
    try {
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel(demo.CHANNEL);
        channel.addEventListener("message", (event) => {
          const data = event && event.data;
          if (data && data.drawn && data.seed) playDemoDraw(demo, pack, data.seed, button);
        });
      }
    } catch (error) {
      /* Polling localStorage still picks up the admin draw. */
    }
    window.addEventListener("storage", (event) => {
      if (!event || event.key !== demo.DRAW_KEY) return;
      watchDemoDraw(demo, pack, button);
    });
    const existing = demo.readDemoDraw();
    if (existing && existing.seed) {
      await playDemoDraw(demo, pack, existing.seed, button);
      return;
    }
    watchDemoDraw(demo, pack, button);
  }

    function boot() {
      idleReel([]);
      window.addEventListener("resize", () => {
        paint();
      });
      if (rankQuery) {
        rankQuery.addEventListener("input", () => {
          rankFilter = rankQuery.value || "";
          renderRank();
        });
      }
      if (rankSearch) {
        rankSearch.addEventListener("submit", (event) => {
          event.preventDefault();
        });
      }
      document.addEventListener("visibilitychange", () => {
        if (document.hidden || resultShown) return;
        if (window.GiveawayDemo && window.GiveawayDemo.isDemo(window.location.search)) return;
        stopStatePoll();
        watchDraw();
      });
      if (window.GiveawayDemo && window.GiveawayDemo.isDemo(window.location.search)) {
        runDemo();
        return;
      }
      load();
    }

    if (document.fonts && document.fonts.ready) document.fonts.ready.then(boot);
    else boot();
  }

  return {
    LIVE_MS: LIVE_MS,
    STATE_MS: STATE_MS,
    CLAIM_MS: CLAIM_MS,
    WAITING_NOTE: WAITING_NOTE,
    OPEN_NOTE: OPEN_NOTE,
    IDLE_NOTE: IDLE_NOTE,
    EMPTY_NOTE: EMPTY_NOTE,
    SHOW_NOTE: SHOW_NOTE,
    plan: plan,
    drawIdOf: drawIdOf,
    livePeople: livePeople,
    liveNote: liveNote,
    start: start,
  };
});
