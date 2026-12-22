// Presentation helpers for the giveaway name scroll and clasament.
// Winner selection stays in draw-math.js. This file only ranks names and
// builds the reel that lands on a winner already chosen elsewhere.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.GiveawayScroll = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function weightOf(row) {
    if (row && Number.isInteger(row.weight) && row.weight > 0) return row.weight;
    if (row && Number.isInteger(row.entries) && row.entries > 0) return row.entries;
    const numeric = Number(row && (row.weight != null ? row.weight : row.entries));
    if (Number.isInteger(numeric) && numeric > 0) return numeric;
    return 0;
  }

  function pictureOf(row) {
    if (!row || typeof row !== "object") return "";
    const keys = ["avatar", "avatarUrl", "picture", "photo", "image", "profilePicture"];
    for (let i = 0; i < keys.length; i++) {
      const value = row[keys[i]];
      if (typeof value === "string" && /^https?:\/\//i.test(value.trim())) return value.trim();
    }
    return "";
  }

  function handleOf(row) {
    return String((row && (row.handle || row.displayName)) || "").replace(/^@+/, "");
  }

  function normalizePerson(row, index) {
    const entries = weightOf(row);
    const handle = handleOf(row);
    if (!entries || !handle) return null;
    return {
      key: (row && row.key) || (row && row.platform ? row.platform + ":" + handle : handle) || String(index),
      handle: handle,
      displayName: (row && row.displayName) || "",
      platform: (row && row.platform) || "",
      entries: entries,
      picture: pictureOf(row),
    };
  }

  function peopleFrom(list) {
    const source = Array.isArray(list) ? list : [];
    const people = [];
    for (let index = 0; index < source.length; index++) {
      const person = normalizePerson(source[index], index);
      if (person) people.push(person);
    }
    return people;
  }

  function rankPeople(list) {
    const people = peopleFrom(list);
    const total = people.reduce((sum, row) => sum + row.entries, 0);
    people.sort((a, b) => {
      return b.entries - a.entries
        || a.handle.localeCompare(b.handle, "ro")
        || a.platform.localeCompare(b.platform);
    });
    return people.map((row, index) => ({
      rank: index + 1,
      key: row.key,
      handle: row.handle,
      displayName: row.displayName,
      platform: row.platform,
      entries: row.entries,
      picture: row.picture,
      chance: total > 0 ? row.entries / total : 0,
    }));
  }

  function formatChance(chance) {
    const value = Number(chance);
    if (!Number.isFinite(value) || value <= 0) return "0%";
    const percent = value * 100;
    const digits = percent >= 10 ? 1 : percent >= 1 ? 1 : 2;
    return percent.toLocaleString("ro-RO", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }) + "%";
  }

  function matchesQuery(row, query) {
    const needle = String(query || "").replace(/^@+/, "").trim().toLowerCase();
    if (!needle) return true;
    const handle = String(row && row.handle || "").toLowerCase();
    const name = String(row && row.displayName || "").toLowerCase();
    const platform = String(row && row.platform || "").toLowerCase();
    return handle.includes(needle) || name.includes(needle) || platform.includes(needle);
  }

  function mulberry32(seed) {
    let state = seed >>> 0;
    return function next() {
      state += 0x6D2B79F5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, random) {
    const copy = list.slice();
    const rng = typeof random === "function" ? random : Math.random;
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const swap = copy[i];
      copy[i] = copy[j];
      copy[j] = swap;
    }
    return copy;
  }

  function findWinner(people, winner) {
    if (!winner) return null;
    if (typeof winner === "string") {
      return people.find((row) => row.key === winner || row.handle === winner.replace(/^@+/, "")) || null;
    }
    if (winner.key) {
      const byKey = people.find((row) => row.key === winner.key);
      if (byKey) return byKey;
    }
    const handle = handleOf(winner);
    if (!handle) return null;
    return people.find((row) => row.handle === handle && (!winner.platform || row.platform === winner.platform))
      || people.find((row) => row.handle === handle)
      || normalizePerson(winner, 0);
  }

  function buildReel(list, winner, options) {
    const people = peopleFrom(list);
    const opts = options || {};
    const loops = Math.max(6, Number(opts.loops) || 10);
    const random = typeof opts.random === "function" ? opts.random : Math.random;
    if (!people.length) {
      return { items: [], landIndex: 0, winner: null };
    }
    const chosen = findWinner(people, winner);
    const items = [];
    const repeats = chosen ? loops : 1;
    for (let loop = 0; loop < repeats; loop++) {
      const batch = shuffle(people, random);
      for (let i = 0; i < batch.length; i++) items.push(batch[i]);
    }
    if (!chosen) {
      return { items: items, landIndex: Math.min(2, items.length - 1), winner: null };
    }
    const before = people.filter((row) => row.key !== chosen.key);
    const pad = before.length ? shuffle(before, random) : [chosen];
    items.push(pad[0] || chosen);
    items.push(chosen);
    items.push(pad[1] || pad[0] || chosen);
    return {
      items: items,
      landIndex: items.length - 2,
      winner: chosen,
    };
  }

  function easeOutCubic(t) {
    const x = Math.min(1, Math.max(0, t));
    return 1 - Math.pow(1 - x, 3);
  }

  function easeOutQuint(t) {
    const x = Math.min(1, Math.max(0, t));
    return 1 - Math.pow(1 - x, 5);
  }

  function scrollEase(t) {
    const x = Math.min(1, Math.max(0, t));
    if (x < 0.18) return (x / 0.18) * 0.42;
    const rest = (x - 0.18) / 0.82;
    return 0.42 + 0.58 * easeOutQuint(rest);
  }

  function offsetForIndex(index, itemSize) {
    return Math.max(0, index) * itemSize;
  }

  function indexAtOffset(offset, itemSize, count) {
    if (!count || itemSize <= 0) return 0;
    const raw = Math.round(offset / itemSize);
    if (raw < 0) return 0;
    if (raw >= count) return count - 1;
    return raw;
  }

  return {
    weightOf: weightOf,
    pictureOf: pictureOf,
    handleOf: handleOf,
    normalizePerson: normalizePerson,
    peopleFrom: peopleFrom,
    rankPeople: rankPeople,
    formatChance: formatChance,
    matchesQuery: matchesQuery,
    mulberry32: mulberry32,
    shuffle: shuffle,
    findWinner: findWinner,
    buildReel: buildReel,
    easeOutCubic: easeOutCubic,
    easeOutQuint: easeOutQuint,
    scrollEase: scrollEase,
    offsetForIndex: offsetForIndex,
    indexAtOffset: indexAtOffset,
  };
});
