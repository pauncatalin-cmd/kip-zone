(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GiveawayWheelPage = api;
  const hasWheel = typeof document !== "undefined" && document.getElementById && document.getElementById("gw-wheel");
  if (hasWheel) api.start();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const LIVE_MS = 20000;
  const WAITING_NOTE = "Așteptăm extragerea din 24 decembrie, ora 20:00 (Europa/București).";
  const OPEN_NOTE = "Lista live de acum, cu toți participanții eligibili. Felia e mai mare dacă ai mai multe intrări. Se actualizează singură cât timp înscrierile sunt deschise. Roata nu se învârte înainte de extragere.";
  const IDLE_NOTE = "Lista live de acum, cu toți participanții eligibili. Felia e mai mare dacă ai mai multe intrări. Înscrierile nu sunt deschise acum. Roata nu se învârte înainte de extragere.";
  const EMPTY_NOTE = "Lista live e goală momentan. Când intră lume, feliile apar aici și cresc odată cu intrările.";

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
      return { mode: "snapshot", spin: Boolean(winner), poll: false, people: list };
    }
    if (unavailable || (rosterData && rosterData.configured === false)) {
      return { mode: "waiting", spin: false, poll: false, people: [] };
    }
    const frozen = Boolean(rosterData && rosterData.frozen);
    const open = !rosterData || rosterData.open !== false;
    return {
      mode: "live",
      spin: false,
      poll: !frozen && open,
      people: livePeople(rosterData),
    };
  }

  function liveNote(view, rosterData) {
    if (!view.people.length) return EMPTY_NOTE;
    if (rosterData && rosterData.open) return OPEN_NOTE;
    return IDLE_NOTE;
  }

  function start() {
  const canvas = document.getElementById("gw-wheel");
  const note = document.getElementById("gw-wheel-note");
  const result = document.getElementById("gw-result");
  const alertEl = document.getElementById("gw-alert");
  const commitEl = document.getElementById("gw-commit");
  const snapshotEl = document.getElementById("gw-snapshot");
  const checkEl = document.getElementById("gw-check");
  const seedEl = document.getElementById("gw-seed");
  const reel = document.getElementById("gw-reel");
  const colors = ["#121614", "#12343a", "#2a2412", "#3a2218"];
  let spinToken = 0;
  let pollTimer = 0;
  let ticking = false;
  let seen = false;

  function platformLabel(id) {
    if (id === "tiktok") return "TikTok";
    if (id === "youtube") return "YouTube";
    return id || "";
  }

  function setText(el, text) {
    if (el) el.textContent = text;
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
  }

  function fitCanvas() {
    const css = Math.max(canvas.clientWidth || 640, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(css * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    return px;
  }

  function paint(slices, highlight) {
    const size = fitCanvas();
    const ctx = canvas.getContext("2d");
    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 8;
    ctx.clearRect(0, 0, size, size);
    const list = slices && slices.length ? slices : [{ handle: "24 DEC", start: 0, end: Math.PI * 2, mid: Math.PI, arc: Math.PI * 2, label: true, winner: false, weight: 1 }];
    for (let index = 0; index < list.length; index++) {
      const slice = list[index];
      const start = -Math.PI / 2 + slice.start;
      const end = -Math.PI / 2 + slice.end;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = highlight && slice.winner ? "#ffd34f" : colors[index % colors.length];
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffd34f55";
    ctx.lineWidth = Math.max(2, size / 220);
    ctx.stroke();
    for (let index = 0; index < list.length; index++) {
      const slice = list[index];
      const wideEnough = slice.label || (highlight && slice.winner && slice.arc >= 0.22);
      if (highlight && slice.winner && slice.arc < 0.08) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-Math.PI / 2 + slice.mid);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(radius, 0);
        ctx.strokeStyle = "#ffd34f";
        ctx.lineWidth = Math.max(3, size / 140);
        ctx.stroke();
        ctx.restore();
      }
      if (!wideEnough) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.PI / 2 + slice.mid);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = highlight && slice.winner ? "#080a0b" : "#f6f3e9";
      ctx.font = "600 " + Math.round(size / 42) + "px Barlow, Arial, sans-serif";
      ctx.fillText(String(slice.handle).replace(/^@+/, "").slice(0, 14), radius - size / 18, 0);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.09, 0, Math.PI * 2);
    ctx.fillStyle = "#080a0b";
    ctx.fill();
    ctx.lineWidth = Math.max(3, size / 160);
    ctx.strokeStyle = "#ffd34f";
    ctx.stroke();
    ctx.fillStyle = "#ffd34f";
    ctx.font = "800 " + Math.round(size / 26) + "px 'Barlow Condensed', Impact, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("GTA 6", cx, cy);
  }

  function spinSlices(slices, winnerKey, onFrame, onDone) {
    const wheel = window.GiveawayWheel;
    const winner = slices.find((slice) => slice.key === winnerKey) || slices[0];
    const token = ++spinToken;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    canvas.style.transition = "none";
    canvas.style.willChange = "transform";
    if (!winner || reduce) {
      if (winner) canvas.style.transform = "rotate(" + wheel.landingRotation(winner.mid) + "rad)";
      if (winner) onFrame(winner);
      onDone();
      return;
    }
    const theta = wheel.landingRotation(winner.mid);
    const duration = 6500;
    const started = performance.now();
    canvas.style.transform = "rotate(0rad)";
    function frame(now) {
      if (token !== spinToken) return;
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const angle = theta * eased;
      canvas.style.transform = "rotate(" + angle + "rad)";
      const under = wheel.sliceAt(slices, wheel.pointerFromRotation(angle));
      if (under) onFrame(under);
      if (t < 1) requestAnimationFrame(frame);
      else onDone();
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

  function renderResult(data) {
    result.replaceChildren();
    const list = data && data.snapshot && data.snapshot.list;
    const winner = data && data.result && data.result.winner;
    if (!winner) {
      addRow("Câștigător", "Încă nu este extras.");
      paint(window.GiveawayWheel.layoutSlices(list || [], ""), false);
      showReel("", false);
      if (list) setText(note, WAITING_NOTE);
      return;
    }
    const slices = window.GiveawayWheel.layoutSlices(list || [], winner.key);
    paint(slices, false);
    showReel("", false);
    spinSlices(slices, winner.key, (under) => {
      showReel("@" + under.handle, false);
    }, () => {
      paint(slices, true);
      showReel("@" + winner.handle, true);
    });
    addRow("Câștigător", personLine(winner, winner.entries));
    (data.result.reserves || []).forEach((reserve, index) => {
      addRow("Rezerva " + (index + 1), personLine(reserve, reserve.entries));
    });
    setText(note, "Roata e doar de spectacol. Numele de sub ea e rezultatul.");
  }

  async function verify(data) {
    const math = window.GiveawayDraw;
    const list = data && data.snapshot && data.snapshot.list;
    if (!math || !list) {
      setText(checkEl, "Se verifică după ce există lista și seed-ul.");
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
        setText(checkEl, "Lista înghețată se potrivește cu hash-ul public. Seed-ul încă nu este arătat.");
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

  function schedulePoll() {
    if (pollTimer) return;
    pollTimer = window.setTimeout(() => {
      pollTimer = 0;
      load();
    }, LIVE_MS);
  }

  function renderLive(view, rosterData) {
    paint(window.GiveawayWheel.layoutSlices(view.people, ""), false);
    showReel("", false);
    result.replaceChildren();
    addRow("Câștigător", "Încă nu este extras.");
    setText(note, liveNote(view, rosterData));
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
        paint([], false);
        result.replaceChildren();
        addRow("Câștigător", "Încă nu e extras.");
        return;
      }
      showAlert("");
      setText(commitEl, drawData.commit && drawData.commit.hash ? drawData.commit.hash : "Încă nu a fost publicat.");
      setText(snapshotEl, drawData.snapshot && drawData.snapshot.hash ? drawData.snapshot.hash : "Lista nu este înghețată.");
      setText(seedEl, drawData.result && drawData.result.seed ? drawData.result.seed : "Ascuns până la extragere.");
      if (view.mode === "snapshot") {
        stopPolling();
        seen = true;
        renderResult(drawData);
        verify(drawData);
        return;
      }
      if (seen && (!rosterData || rosterData.ok === false)) {
        keepPolling = true;
        return;
      }
      renderLive(view, rosterData);
      seen = true;
      keepPolling = view.poll;
    } catch (error) {
      if (!seen) {
        showAlert("Extragerea nu poate fi citită acum. Reîncarcă pagina.");
        paint([], false);
      }
      keepPolling = true;
    } finally {
      ticking = false;
      if (keepPolling) schedulePoll();
      else stopPolling();
    }
  }

  function finishDemo(pack, drawn, slices) {
    paint(slices, true);
    showReel("@" + drawn.winner.handle, true);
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
    setText(commitEl, pinned ? await window.GiveawayDraw.sha256Hex(pinned) : "Se calculează la fiecare pornire.");
    setText(snapshotEl, pack.snapshotHash);
    setText(seedEl, pinned ? pinned : "Un seed nou la fiecare pornire.");
    setText(note, pack.participants > 40
      ? "Simulare cu " + pack.participants + " nume de test. Felia e mai mare dacă ai mai multe intrări. Numele lungi apar sub săgeată."
      : "Simulare cu nume de test. La fiecare pornire iese alt câștigător.");
    if (pinned) setText(note, "Simulare. Adresa reia același rezultat.");
    result.replaceChildren();
    addRow("Câștigător", "Încă nu este extras.");
    const query = demo.demoQuery(window.location.search);
    const back = document.querySelector('a.back[href="/giveaway/"], a.back[href^="/giveaway/?"]');
    if (back) back.href = "/giveaway/?" + query;
    const slices = window.GiveawayWheel.layoutSlices(pack.list, "");
    paint(slices, false);
    showReel("", false);
    const button = document.getElementById("gw-demo-start");
    if (!button) return;
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      const seed = pinned || demo.randomSeed();
      const drawn = await demo.drawWith(window.GiveawayDraw, pack, seed);
      const marked = window.GiveawayWheel.layoutSlices(pack.list, drawn.winner.key);
      setText(commitEl, drawn.commitHash);
      setText(seedEl, drawn.seed);
      setText(note, "Se învârte. Cine are mai multe intrări are o felie mai mare.");
      paint(marked, false);
      showReel("@" + marked[0].handle, false);
      spinSlices(marked, drawn.winner.key, (under) => {
        showReel("@" + under.handle, false);
      }, () => {
        finishDemo(pack, drawn, marked);
        button.disabled = false;
        button.textContent = pinned ? "Repetă același rezultat" : "Pornește din nou";
      });
    });
  }

    function boot() {
      paint([], false);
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
    WAITING_NOTE: WAITING_NOTE,
    OPEN_NOTE: OPEN_NOTE,
    IDLE_NOTE: IDLE_NOTE,
    EMPTY_NOTE: EMPTY_NOTE,
    plan: plan,
    livePeople: livePeople,
    liveNote: liveNote,
    start: start,
  };
});
