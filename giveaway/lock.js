// Homepage giveaway button lock. Safe if the API is down.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GiveawayLock = api;
  if (typeof document !== "undefined" && document.querySelector && document.querySelector("[data-giveaway-lock]")) {
    api.mount(document);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CLOSE_MS = Date.parse("2026-12-24T20:00:00+02:00");
  const FALLBACK_MS = Date.parse("2026-12-25T00:00:00+02:00");
  const LOCK_LABEL = "Giveaway încheiat";
  const OPEN_LABEL = "Giveaway GTA 6";
  const POLL_MS = 20000;

  function finishedStatus(status) {
    return status === "confirmed" || status === "exhausted";
  }

  function previewHost(hostname) {
    const host = String(hostname || "");
    return host === "localhost" || host === "127.0.0.1" || host.endsWith(".vercel.app");
  }

  function forceLock(search, hostname) {
    if (!previewHost(hostname)) return false;
    try {
      return new URLSearchParams(String(search || "").replace(/^\?/, "")).get("gwlock") === "1";
    } catch (error) {
      return false;
    }
  }

  function shouldLock(options) {
    const now = Number(options && options.now);
    if (options && options.force) return true;
    if (!Number.isFinite(now) || now < CLOSE_MS) return false;
    if (options && options.apiOk) return finishedStatus(options.claimStatus);
    return now >= FALLBACK_MS;
  }

  function lockIcon() {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="11" width="14" height="10" rx="1.6"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  }

  function apply(link, locked) {
    if (!link) return;
    const label = link.querySelector("[data-giveaway-label]") || link.querySelector("span");
    if (locked) {
      link.classList.add("is-locked");
      link.setAttribute("aria-disabled", "true");
      link.setAttribute("tabindex", "-1");
      link.removeAttribute("href");
      if (label) label.textContent = LOCK_LABEL;
      const current = link.querySelector("svg");
      if (current && current.getAttribute("data-lock-icon") !== "1") {
        const holder = document.createElement("span");
        holder.innerHTML = lockIcon();
        const icon = holder.firstChild;
        icon.setAttribute("data-lock-icon", "1");
        current.replaceWith(icon);
      }
      return;
    }
    link.classList.remove("is-locked");
    link.removeAttribute("aria-disabled");
    link.removeAttribute("tabindex");
    if (!link.getAttribute("href")) link.setAttribute("href", "/giveaway/");
    if (label) label.textContent = OPEN_LABEL;
  }

  function buttons(doc) {
    return Array.prototype.slice.call(doc.querySelectorAll("[data-giveaway-lock], a.giveaway-link, a[href='/giveaway/'], a[href='/giveaway']"));
  }

  async function readClaim(fetchImpl) {
    const response = await fetchImpl("/api/giveaway/claim", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok || !data || data.ok === false) {
      return { apiOk: false, claimStatus: "" };
    }
    return {
      apiOk: true,
      claimStatus: data.claim && data.claim.status ? data.claim.status : (data.phase || ""),
    };
  }

  function mount(doc) {
    const view = doc.defaultView || globalThis;
    const links = buttons(doc);
    if (!links.length) return;
    const forced = forceLock(view.location && view.location.search, view.location && view.location.hostname);

    async function refresh() {
      let apiOk = false;
      let claimStatus = "";
      try {
        const state = await readClaim(view.fetch.bind(view));
        apiOk = state.apiOk;
        claimStatus = state.claimStatus;
      } catch (error) {
        apiOk = false;
      }
      const locked = shouldLock({
        now: Date.now(),
        apiOk: apiOk,
        claimStatus: claimStatus,
        force: forced,
      });
      links.forEach((link) => apply(link, locked));
    }

    links.forEach((link) => {
      link.addEventListener("click", (event) => {
        if (link.classList.contains("is-locked")) event.preventDefault();
      });
    });

    refresh();
    view.setInterval(refresh, POLL_MS);
  }

  return {
    CLOSE_MS: CLOSE_MS,
    FALLBACK_MS: FALLBACK_MS,
    LOCK_LABEL: LOCK_LABEL,
    finishedStatus: finishedStatus,
    previewHost: previewHost,
    forceLock: forceLock,
    shouldLock: shouldLock,
    mount: mount,
  };
});
