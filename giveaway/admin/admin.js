// Private controls for the GTA 6 giveaway. The admin secret stays in sessionStorage.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  const hasDocument = typeof document !== "undefined" && document && typeof document.getElementById === "function";
  if (hasDocument && document.getElementById("admin-auth")) api.mount(document);
  if (root) root.GiveawayAdmin = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STORAGE_KEY = "kipzone.giveaway.adminSecret";
  const EXPORT_NAME = "gta6-entries.csv";
  const WRONG_PASSWORD = "Parolă greșită";
  const ENDPOINTS = {
    stats: "/api/giveaway/stats",
    draw: "/api/giveaway/draw",
    claim: "/api/giveaway/claim",
    ban: "/api/giveaway/ban",
    unban: "/api/giveaway/unban",
    export: "/api/giveaway/export",
    verify: "/api/giveaway/verify",
  };
  const CONFIRM = {
    freeze: "Îngheți lista de înscrieri? După freeze nu mai intră mesaje noi. Serverul acceptă freeze-ul începând cu 24 decembrie 2026, ora 20:00, Europa/București (19:00 în Germania).",
    reveal: "Extragi câștigătorul cu seed-ul introdus? Rezultatul devine public și nu se mai poate schimba.",
    announce: "Anunți câștigătorul și pornești cele 3 minute? Toți spectatorii vor vedea aceeași numărătoare.",
    next: "Treci la rezerva următoare și pornești din nou cele 3 minute?",
    live: "Extragi câștigătorul acum? Lista se închide și pornesc cele 3 minute.",
  };

  function randomSeedHex() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let out = "";
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }

  function authHeaders(secret, extra) {
    return Object.assign({
      Accept: "application/json",
      Authorization: "Bearer " + secret,
    }, extra || {});
  }

  function drawPayload(action, seed) {
    const body = { action: action };
    if (seed != null) body.seed = seed;
    return body;
  }

  function banPayload(platform, userId) {
    return { platform: platform, userId: userId };
  }

  function failureText(response, data, fallback) {
    const fromApi = data && typeof data.message === "string" ? data.message.trim() : "";
    if (response && response.status === 401) {
      return WRONG_PASSWORD;
    }
    return fromApi || fallback;
  }

  function loginFailureText(response, data) {
    if (response && response.status === 401) return WRONG_PASSWORD;
    const fromApi = data && typeof data.message === "string" ? data.message.trim() : "";
    return fromApi || "Parola nu a putut fi verificată. Încearcă din nou.";
  }

  function isDemoSearch(search) {
    const demo = (typeof globalThis !== "undefined" && globalThis.GiveawayDemo) || null;
    return Boolean(demo && typeof demo.isDemo === "function" && demo.isDemo(search));
  }

  function countOf(primary, secondary) {
    if (typeof primary === "number" && Number.isFinite(primary)) return primary;
    if (typeof secondary === "number" && Number.isFinite(secondary)) return secondary;
    return null;
  }

  function describeStatus(stats, draw) {
    const explicitMissing = Boolean((stats && stats.configured === false) || (draw && draw.configured === false));
    const statsReady = Boolean(stats && stats.ok !== false && stats.configured !== false);
    const drawReady = Boolean(draw && draw.ok !== false && draw.configured !== false);
    const configured = !explicitMissing && (statsReady || drawReady);
    const revealed = Boolean((stats && stats.revealed) || (draw && draw.result));
    const frozen = Boolean((stats && stats.frozen) || (draw && draw.frozen) || (draw && draw.snapshot));
    let phase = "Închisă";
    if (!stats && !draw) phase = "Neconfigurată";
    else if (explicitMissing) phase = "Neconfigurată";
    else if (!configured) phase = "Necunoscută";
    else if (revealed) phase = "Câștigător extras";
    else if (frozen) phase = "Înghețată";
    else if (stats && stats.open) phase = "Deschisă";
    const snapshot = draw && draw.snapshot;
    return {
      configured: configured,
      phase: phase,
      participants: countOf(stats && stats.participants, snapshot && snapshot.participants),
      entries: countOf(stats && stats.entries, snapshot && snapshot.entries),
      commitHash: (draw && draw.commit && draw.commit.hash) || (stats && stats.commitHash) || "",
      snapshotHash: (snapshot && snapshot.hash) || "",
      revealed: revealed,
      frozen: frozen,
      open: Boolean(stats && stats.open),
    };
  }

  function personText(person) {
    if (!person || typeof person !== "object") return "";
    const handle = String(person.handle || "").replace(/^@+/, "");
    const name = handle ? "@" + handle : (person.displayName || person.key || "cont necunoscut");
    const bits = [name];
    if (person.platform === "tiktok") bits.push("TikTok");
    else if (person.platform === "youtube") bits.push("YouTube");
    else if (person.platform) bits.push(String(person.platform));
    if (person.userId) bits.push("ID " + person.userId);
    if (typeof person.entries === "number" && Number.isFinite(person.entries)) {
      bits.push(person.entries + (person.entries === 1 ? " intrare" : " intrări"));
    }
    return bits.join(" · ");
  }

  function formatRemain(ms) {
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return minutes + ":" + String(seconds).padStart(2, "0");
  }

  function claimPhase(claimData) {
    if (!claimData || claimData.ok === false) return "Necunoscută";
    if (!claimData.revealed) return "Înainte de extragere";
    if (!claimData.claim) return "Așteaptă anunțul";
    if (claimData.claim.status === "confirmed") return "A răspuns în chat";
    if (claimData.claim.status === "expired") return "Timpul a expirat";
    if (claimData.claim.status === "exhausted") return "Nu mai sunt rezerve";
    return "Așteaptă răspunsul";
  }

  function winnerLine(draw) {
    const result = draw && draw.result;
    if (!result || !result.winner) return "Încă nu e extras.";
    const parts = [personText(result.winner)];
    const reserves = Array.isArray(result.reserves) ? result.reserves.map(personText).filter(Boolean) : [];
    if (reserves.length) parts.push("Rezerve: " + reserves.join(", "));
    return parts.join(". ");
  }

  function formatCount(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "–";
    return new Intl.NumberFormat("ro-RO").format(value);
  }

  function mount(doc) {
    const view = doc.defaultView || globalThis;
    let pending = 0;
    let generation = 0;
    let claimPoll = 0;
    let claimTick = 0;
    let claimView = null;
    let clockOffset = 0;
    let unlocked = false;
    const demoMode = isDemoSearch(view.location && view.location.search);

    function $(id) {
      return doc.getElementById(id);
    }

    function readSecret() {
      try {
        return view.sessionStorage.getItem(STORAGE_KEY) || "";
      } catch (error) {
        return "";
      }
    }

    function writeSecret(value) {
      view.sessionStorage.setItem(STORAGE_KEY, value);
    }

    function clearSecret() {
      view.sessionStorage.removeItem(STORAGE_KEY);
    }

    function setStatus(el, message, kind) {
      if (!el) return;
      el.textContent = message || "";
      el.classList.toggle("is-ok", kind === "ok");
      el.classList.toggle("is-error", kind === "error");
    }

    function setBusy(busy) {
      ["admin-refresh", "admin-commit-btn", "admin-freeze", "admin-reveal", "admin-ban", "admin-unban", "admin-export", "admin-claim-announce", "admin-claim-next", "admin-claim-confirm", "admin-live-draw"].forEach((id) => {
        const button = $(id);
        if (button) button.disabled = busy;
      });
    }

    function begin() {
      pending += 1;
      setBusy(true);
    }

    function syncLiveButton(revealed) {
      const liveBtn = $("admin-live-draw");
      if (!liveBtn) return;
      if (revealed) {
        liveBtn.disabled = true;
        liveBtn.textContent = "Câștigătorul e extras";
      }
    }

    function end() {
      pending = Math.max(0, pending - 1);
      setBusy(pending > 0);
      if (pending === 0 && claimView) renderClaim(claimView);
      if (pending === 0 && $("admin-phase") && $("admin-phase").textContent === "Câștigător extras") {
        syncLiveButton(true);
      }
    }

    function showPanel(on) {
      unlocked = Boolean(on);
      const panel = $("admin-panel");
      if (panel) panel.hidden = !on;
      const demoBanner = $("admin-demo-banner");
      const demoActions = $("admin-demo-actions");
      if (demoBanner) demoBanner.hidden = !(on && demoMode);
      if (demoActions) demoActions.hidden = !(on && demoMode);
      const liveLink = $("admin-open-draw");
      if (liveLink && demoMode && view.GiveawayDemo) {
        liveLink.href = "/giveaway/extragere/?" + view.GiveawayDemo.demoQuery(view.location.search);
      }
    }

    function requireSecret(statusEl) {
      const secret = readSecret();
      if (!secret || !unlocked) {
        setStatus(statusEl, "Salvează mai întâi parola (GIVEAWAY_ADMIN_SECRET).", "error");
        showPanel(false);
        return "";
      }
      return secret;
    }

    async function verifySecret(secret) {
      const result = await requestJson(ENDPOINTS.verify, secret);
      return result;
    }

    async function unlockWithSecret(secret, statusEl) {
      setStatus(statusEl, "Se verifică parola…", "");
      try {
        const result = await verifySecret(secret);
        if (!result.response.ok || !result.data || result.data.ok === false) {
          try {
            clearSecret();
          } catch (error) {
            /* Keep the form locked even if storage is blocked. */
          }
          showPanel(false);
          stopClaimWatch();
          setStatus(statusEl, loginFailureText(result.response, result.data), "error");
          return false;
        }
        try {
          writeSecret(secret);
        } catch (error) {
          setStatus(statusEl, "Browserul nu a putut păstra parola în acest tab.", "error");
          showPanel(false);
          return false;
        }
        showPanel(true);
        setStatus(statusEl, demoMode ? "Parola e corectă. Ești în simulare: extragerea nu atinge datele reale." : "Parola e corectă. Uneltele de admin sunt deblocate.", "ok");
        if (demoMode) refreshDemo();
        else {
          refresh();
          watchClaim();
        }
        return true;
      } catch (error) {
        showPanel(false);
        setStatus(statusEl, "Nu m-am putut conecta. Încearcă din nou.", "error");
        return false;
      }
    }

    function refreshDemo() {
      const demo = view.GiveawayDemo;
      const stored = demo && demo.readDemoDraw ? demo.readDemoDraw() : null;
      const phase = $("admin-phase");
      const winner = $("admin-winner");
      const configured = $("admin-configured");
      if (configured) configured.textContent = "Simulare";
      if (phase) phase.textContent = stored ? "Câștigător extras" : "Simulare";
      if (winner) winner.textContent = stored ? "Câștigătorul de simulare e trimis spre pagina extragerii." : "Încă nu e extras.";
      syncLiveButton(Boolean(stored));
      setStatus($("admin-status-note"), "Simulare locală. Datele reale nu sunt citite.", "ok");
    }

    function render(stats, draw) {
      const described = describeStatus(stats, draw);
      const configured = $("admin-configured");
      const phase = $("admin-phase");
      const participants = $("admin-participants");
      const entries = $("admin-entries");
      const commit = $("admin-commit");
      const snapshot = $("admin-snapshot");
      const winner = $("admin-winner");
      if (configured) configured.textContent = described.configured ? "Da" : "Nu";
      if (phase) phase.textContent = described.phase;
      if (participants) participants.textContent = formatCount(described.participants);
      if (entries) entries.textContent = formatCount(described.entries);
      if (commit) commit.textContent = described.commitHash || "Încă nu e publicat.";
      if (snapshot) snapshot.textContent = described.snapshotHash || "Lista nu e înghețată.";
      if (winner) winner.textContent = winnerLine(draw);
      syncLiveButton(described.revealed);
    }

    function remainingOf(claim) {
      if (!claim || claim.status !== "waiting") return 0;
      return Math.max(0, Number(claim.endsMs) - (Date.now() + clockOffset));
    }

    function renderClaim(data, syncClock) {
      claimView = data;
      if (syncClock && data && typeof data.nowMs === "number") clockOffset = data.nowMs - Date.now();
      const phase = $("admin-claim-phase");
      const who = $("admin-claim-who");
      const timer = $("admin-claim-timer");
      const reply = $("admin-claim-reply");
      const announce = $("admin-claim-announce");
      const next = $("admin-claim-next");
      const confirm = $("admin-claim-confirm");
      const exhausted = $("admin-claim-exhausted");
      if (phase) phase.textContent = claimPhase(data);
      if (exhausted) exhausted.hidden = !(data && data.claim && data.claim.status === "exhausted");
      if (!data || !data.claim) {
        if (who) who.textContent = data && data.revealed ? "Se anunță câștigătorul…" : "–";
        if (timer) timer.textContent = "–";
        if (reply) reply.textContent = "–";
        if (announce) announce.disabled = !(data && data.revealed);
        if (next) next.disabled = true;
        if (confirm) confirm.disabled = true;
        return;
      }
      const claim = data.claim;
      if (who) who.textContent = personText(claim);
      if (timer) timer.textContent = claim.status === "waiting" ? formatRemain(remainingOf(claim)) : (claim.status === "expired" ? "0:00" : "Oprit");
      if (reply) reply.textContent = claim.confirmedText || (claim.messages && claim.messages.length ? claim.messages[claim.messages.length - 1].text : "Încă nu a scris.");
      if (announce) announce.disabled = true;
      if (next) next.disabled = !(data.canAdvance && data.hasNext);
      if (confirm) confirm.disabled = !data.canConfirm;
    }

    function stopClaimWatch() {
      if (claimPoll) {
        view.clearTimeout(claimPoll);
        claimPoll = 0;
      }
      if (claimTick) {
        view.clearInterval(claimTick);
        claimTick = 0;
      }
    }

    async function watchClaim() {
      const secret = readSecret();
      if (!secret) {
        stopClaimWatch();
        return;
      }
      try {
        const result = await requestJson(ENDPOINTS.claim, secret);
        if (readSecret() !== secret) return;
        if (result.data) renderClaim(result.data, true);
      } catch (error) {
        /* Keep the last claim on screen. */
      }
      if (!claimTick) {
        claimTick = view.setInterval(() => {
          if (claimView) renderClaim(claimView);
        }, 250);
      }
      claimPoll = view.setTimeout(watchClaim, 1000);
    }

    async function requestJson(url, secret, options) {
      const headers = authHeaders(secret);
      const init = {
        method: (options && options.method) || "GET",
        headers: headers,
        cache: "no-store",
      };
      if (options && Object.prototype.hasOwnProperty.call(options, "body")) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(options.body);
      }
      const response = await view.fetch(url, init);
      let data = null;
      try {
        data = await response.json();
      } catch (error) {
        data = null;
      }
      return { response: response, data: data };
    }

    async function refresh() {
      const note = $("admin-status-note");
      const secret = requireSecret(note);
      if (!secret) return;
      const ticket = ++generation;
      begin();
      setStatus(note, "Se încarcă situația…", "");
      try {
        const statsResult = await requestJson(ENDPOINTS.stats, secret);
        const drawResult = await requestJson(ENDPOINTS.draw, secret);
        if (ticket !== generation || readSecret() !== secret) return;
        render(statsResult.data, drawResult.data);
        const claimResult = await requestJson(ENDPOINTS.claim, secret);
        if (ticket !== generation || readSecret() !== secret) return;
        renderClaim(claimResult.data, true);
        const failed = [statsResult, drawResult, claimResult].find((item) => !item.response.ok || !item.data || item.data.ok === false);
        if (failed) {
          setStatus(note, failureText(failed.response, failed.data, "Nu pot citi situația. Încearcă din nou."), "error");
        } else {
          setStatus(note, "Situația e actualizată.", "ok");
        }
      } catch (error) {
        if (ticket !== generation) return;
        setStatus(note, "Nu m-am putut conecta. Încearcă din nou.", "error");
      } finally {
        end();
      }
    }

    async function postAction(url, body, statusEl, success) {
      const secret = requireSecret(statusEl);
      if (!secret) return;
      if (demoMode) {
        setStatus(statusEl, "În simulare nu se modifică datele reale. Folosește „Extrage câștigătorul”.", "error");
        return;
      }
      const ticket = ++generation;
      begin();
      setStatus(statusEl, "Se trimite…", "");
      try {
        const result = await requestJson(url, secret, { method: "POST", body: body });
        if (ticket !== generation || readSecret() !== secret) return;
        if (!result.response.ok || !result.data || result.data.ok === false) {
          setStatus(statusEl, failureText(result.response, result.data, "Acțiunea nu a reușit. Încearcă din nou."), "error");
          return;
        }
        success(result.data);
        await refresh();
      } catch (error) {
        if (ticket !== generation) return;
        setStatus(statusEl, "Nu m-am putut conecta. Încearcă din nou.", "error");
      } finally {
        end();
      }
    }

    function trimmed(id) {
      const input = $(id);
      const value = input ? input.value.trim() : "";
      if (input) input.value = value;
      return value;
    }

    const authForm = $("admin-auth");
    if (authForm) {
      authForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = $("admin-secret");
        const submit = authForm.querySelector("button[type='submit']");
        const value = input ? input.value.trim() : "";
        if (!value) {
          setStatus($("admin-auth-status"), "Introdu GIVEAWAY_ADMIN_SECRET.", "error");
          showPanel(false);
          return;
        }
        if (submit) submit.disabled = true;
        const ok = await unlockWithSecret(value, $("admin-auth-status"));
        if (submit) submit.disabled = false;
        if (ok && input) input.value = "";
      });
    }

    const logout = $("admin-logout");
    if (logout) {
      logout.addEventListener("click", () => {
        generation += 1;
        pending = 0;
        setBusy(false);
        try {
          clearSecret();
        } catch (error) {
          /* Still hide the tools if storage is already blocked. */
        }
        showPanel(false);
        stopClaimWatch();
        unlocked = false;
        setStatus($("admin-auth-status"), "Parola a fost ștearsă din acest tab.", "ok");
      });
    }

    const refreshButton = $("admin-refresh");
    if (refreshButton) refreshButton.addEventListener("click", () => {
      if (demoMode) refreshDemo();
      else refresh();
    });

    async function runDemoDraw(statusEl) {
      const demo = view.GiveawayDemo;
      const math = view.GiveawayDraw;
      if (!demo || !math) {
        setStatus(statusEl, "Simularea nu s-a încărcat. Reîncarcă pagina.", "error");
        return;
      }
      const existing = demo.readDemoDraw();
      if (existing) {
        refreshDemo();
        setStatus(statusEl, "Câștigătorul de simulare era deja extras. Pagina extragerii îl poate arăta fără refresh.", "ok");
        return;
      }
      setStatus(statusEl, "Se extrage simularea…", "");
      try {
        const count = demo.demoCount(view.location.search);
        const pack = await demo.prepare(math, count);
        const seed = demo.demoSeed(view.location.search) || demo.randomSeed();
        const drawn = await demo.drawWith(math, pack, seed);
        demo.writeDemoDraw({ seed: drawn.seed, drawId: drawn.seed, at: new Date().toISOString() });
        refreshDemo();
        const who = drawn.winner ? " @" + String(drawn.winner.handle || "").replace(/^@+/, "") + "." : "";
        setStatus(statusEl, "Câștigătorul de simulare a fost extras." + who + " Pagina extragerii pornește singură roata.", "ok");
      } catch (error) {
        setStatus(statusEl, "Simularea nu a putut porni. Încearcă din nou.", "error");
      }
    }

    const liveDraw = $("admin-live-draw");
    if (liveDraw) {
      liveDraw.addEventListener("click", () => {
        const statusEl = $("admin-live-status");
        if (liveDraw.disabled) return;
        if (!requireSecret(statusEl)) return;
        if (demoMode) {
          runDemoDraw(statusEl);
          return;
        }
        postAction(ENDPOINTS.draw, drawPayload("live"), statusEl, (data) => {
          const who = data && data.result && data.result.winner ? " " + personText(data.result.winner) + "." : "";
          const again = data && data.status === "already_drawn";
          setStatus(statusEl, (again ? "Câștigătorul era deja extras." : "Câștigătorul a fost extras.") + who + " Cele 3 minute au pornit.", "ok");
        });
      });
    }

    const demoReset = $("admin-demo-reset");
    if (demoReset) {
      demoReset.addEventListener("click", () => {
        if (!demoMode || !view.GiveawayDemo) return;
        view.GiveawayDemo.clearDemoDraw();
        const liveBtn = $("admin-live-draw");
        if (liveBtn) {
          liveBtn.disabled = false;
          liveBtn.textContent = "Extrage câștigătorul";
        }
        refreshDemo();
        setStatus($("admin-live-status"), "Simularea a fost resetată. Poți extrage din nou.", "ok");
      });
    }

    const generate = $("admin-seed-generate");
    if (generate) {
      generate.addEventListener("click", () => {
        const input = $("admin-seed");
        if (!input) return;
        input.value = randomSeedHex();
        setStatus($("admin-commit-status"), "Seed nou, 32 de octeți, în hex. Copiază-l acum. Serverul nu îl salvează.", "ok");
      });
    }

    const copy = $("admin-seed-copy");
    if (copy) {
      copy.addEventListener("click", async () => {
        const input = $("admin-seed");
        const statusEl = $("admin-commit-status");
        const value = input ? input.value : "";
        if (!value.trim()) {
          setStatus(statusEl, "Nu există un seed de copiat.", "error");
          return;
        }
        try {
          if (view.navigator && view.navigator.clipboard && view.navigator.clipboard.writeText) {
            await view.navigator.clipboard.writeText(value);
            setStatus(statusEl, "Seed-ul a fost copiat. Salvează-l într-un loc sigur. Serverul nu îl păstrează.", "ok");
            return;
          }
        } catch (error) {
          /* Select the field so the owner can copy it by hand. */
        }
        if (input) {
          input.focus();
          input.select();
        }
        setStatus(statusEl, "Nu am putut copia automat. Seed-ul e selectat: copiază-l cu Ctrl+C și salvează-l.", "error");
      });
    }

    const commit = $("admin-commit-btn");
    if (commit) {
      commit.addEventListener("click", () => {
        const seed = trimmed("admin-seed");
        if (!seed) {
          setStatus($("admin-commit-status"), "Introdu un seed sau generează unul.", "error");
          return;
        }
        postAction(ENDPOINTS.draw, drawPayload("commit", seed), $("admin-commit-status"), (data) => {
          const saved = data && data.message ? data.message : "Seed-ul nu a fost salvat. Păstrează-l până la extragerea live.";
          const hash = data && data.hash ? " Hash: " + data.hash + "." : "";
          setStatus($("admin-commit-status"), "Hash-ul a fost publicat. " + saved + hash, "ok");
        });
      });
    }

    const freeze = $("admin-freeze");
    if (freeze) {
      freeze.addEventListener("click", () => {
        const statusEl = $("admin-freeze-status");
        if (!view.confirm(CONFIRM.freeze)) {
          setStatus(statusEl, "Ai anulat înghețarea listei.", "");
          return;
        }
        postAction(ENDPOINTS.draw, drawPayload("freeze"), statusEl, (data) => {
          const hash = data && data.hash ? " Hash: " + data.hash + "." : "";
          const people = data && typeof data.participants === "number" ? " Participanți: " + formatCount(data.participants) + "." : "";
          const total = data && typeof data.entries === "number" ? " Intrări: " + formatCount(data.entries) + "." : "";
          setStatus(statusEl, "Lista a fost înghețată." + hash + people + total, "ok");
        });
      });
    }

    const reveal = $("admin-reveal");
    if (reveal) {
      reveal.addEventListener("click", () => {
        const statusEl = $("admin-reveal-status");
        const seed = trimmed("admin-reveal-seed");
        if (!seed) {
          setStatus(statusEl, "Introdu seed-ul salvat la commit.", "error");
          return;
        }
        if (!view.confirm(CONFIRM.reveal)) {
          setStatus(statusEl, "Ai anulat extragerea.", "");
          return;
        }
        postAction(ENDPOINTS.draw, drawPayload("reveal", seed), statusEl, (data) => {
          const who = data && data.result && data.result.winner ? " " + personText(data.result.winner) + "." : "";
          setStatus(statusEl, "Câștigătorul a fost extras." + who + " Deschide pagina extragerii ca să vezi rezultatul.", "ok");
        });
      });
    }

    function banClick(banned) {
      const statusEl = $("admin-ban-status");
      const platformEl = $("admin-platform");
      const platform = platformEl ? platformEl.value : "";
      const userId = trimmed("admin-user-id");
      if (platform !== "tiktok" && platform !== "youtube") {
        setStatus(statusEl, "Alege platforma tiktok sau youtube.", "error");
        return;
      }
      if (!userId) {
        setStatus(statusEl, "Introdu userId-ul.", "error");
        return;
      }
      const endpoint = banned ? ENDPOINTS.ban : ENDPOINTS.unban;
      const fallback = banned ? "Contul a fost eliminat (ban)." : "Contul a fost reactivat (unban).";
      postAction(endpoint, banPayload(platform, userId), statusEl, (data) => {
        setStatus(statusEl, data && data.message ? data.message : fallback, "ok");
      });
    }

    const announceClaim = $("admin-claim-announce");
    if (announceClaim) {
      announceClaim.addEventListener("click", () => {
        const statusEl = $("admin-claim-status");
        if (!view.confirm(CONFIRM.announce)) {
          setStatus(statusEl, "Ai anulat anunțul.", "");
          return;
        }
        postAction(ENDPOINTS.claim, { action: "announce" }, statusEl, () => {
          setStatus(statusEl, "Câștigătorul a fost anunțat. Cele 3 minute au pornit.", "ok");
        });
      });
    }

    const nextClaim = $("admin-claim-next");
    if (nextClaim) {
      nextClaim.addEventListener("click", () => {
        const statusEl = $("admin-claim-status");
        if (!view.confirm(CONFIRM.next)) {
          setStatus(statusEl, "Ai anulat trecerea la rezervă.", "");
          return;
        }
        postAction(ENDPOINTS.claim, { action: "next", round: claimView && claimView.claim ? claimView.claim.round : 0 }, statusEl, () => {
          setStatus(statusEl, "Rezerva a fost anunțată. Cele 3 minute au pornit din nou.", "ok");
        });
      });
    }

    const confirmClaim = $("admin-claim-confirm");
    if (confirmClaim) {
      confirmClaim.addEventListener("click", () => {
        const statusEl = $("admin-claim-status");
        const text = trimmed("admin-claim-text");
        if (!text) {
          setStatus(statusEl, "Scrie mesajul văzut în chat.", "error");
          return;
        }
        postAction(ENDPOINTS.claim, { action: "confirm", text: text }, statusEl, () => {
          setStatus(statusEl, "Răspunsul a fost confirmat.", "ok");
        });
      });
    }

    const ban = $("admin-ban");
    if (ban) ban.addEventListener("click", () => banClick(true));
    const unban = $("admin-unban");
    if (unban) unban.addEventListener("click", () => banClick(false));

    const exportButton = $("admin-export");
    if (exportButton) {
      exportButton.addEventListener("click", async () => {
        const statusEl = $("admin-export-status");
        const secret = requireSecret(statusEl);
        if (!secret) return;
        if (demoMode) {
          setStatus(statusEl, "În simulare nu se exportă date reale.", "error");
          return;
        }
        const ticket = ++generation;
        begin();
        setStatus(statusEl, "Se pregătește CSV-ul…", "");
        try {
          const response = await view.fetch(ENDPOINTS.export, {
            headers: authHeaders(secret, { Accept: "text/csv, application/json" }),
            cache: "no-store",
          });
          if (ticket !== generation || readSecret() !== secret) return;
          const type = response.headers.get("content-type") || "";
          if (!response.ok || type.indexOf("json") !== -1) {
            let data = null;
            try {
              data = await response.json();
            } catch (error) {
              data = null;
            }
            setStatus(statusEl, failureText(response, data, "Exportul nu a putut fi făcut. Încearcă din nou."), "error");
            return;
          }
          const blob = await response.blob();
          const url = view.URL.createObjectURL(blob);
          const link = doc.createElement("a");
          link.href = url;
          link.download = EXPORT_NAME;
          link.hidden = true;
          doc.body.appendChild(link);
          link.click();
          link.remove();
          view.setTimeout(() => view.URL.revokeObjectURL(url), 1500);
          setStatus(statusEl, "Fișierul gta6-entries.csv a fost descărcat. Nu îl publica.", "ok");
        } catch (error) {
          if (ticket !== generation) return;
          setStatus(statusEl, "Nu m-am putut conecta. Încearcă din nou.", "error");
        } finally {
          end();
        }
      });
    }

    showPanel(false);
    if (readSecret()) {
      setStatus($("admin-auth-status"), "Se verifică parola din acest tab…", "");
      unlockWithSecret(readSecret(), $("admin-auth-status"));
    } else {
      setStatus($("admin-auth-status"), "Lipește GIVEAWAY_ADMIN_SECRET, apoi salveaz-o.", "");
    }
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    EXPORT_NAME: EXPORT_NAME,
    WRONG_PASSWORD: WRONG_PASSWORD,
    ENDPOINTS: ENDPOINTS,
    CONFIRM: CONFIRM,
    randomSeedHex: randomSeedHex,
    authHeaders: authHeaders,
    drawPayload: drawPayload,
    banPayload: banPayload,
    failureText: failureText,
    loginFailureText: loginFailureText,
    isDemoSearch: isDemoSearch,
    describeStatus: describeStatus,
    personText: personText,
    winnerLine: winnerLine,
    formatCount: formatCount,
    formatRemain: formatRemain,
    claimPhase: claimPhase,
    mount: mount,
  };
});
