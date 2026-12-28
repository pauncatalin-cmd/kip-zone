const { handleDraw, handleState, handleVerify } = require("../_lib/giveaway");
const { handleClaim } = require("../_lib/claim");

function queryFlag(req, name) {
  const query = req && req.query;
  if (query && (query[name] === "1" || (Array.isArray(query[name]) && query[name][0] === "1"))) return true;
  const url = String((req && req.url) || "");
  return new RegExp("(?:\\?|&)" + name + "=1(?:&|$)").test(url);
}

function wantsClaim(req) {
  const url = String((req && req.url) || "");
  if (url.includes("/api/giveaway/claim") && !url.includes("claim-chat")) return true;
  return queryFlag(req, "claim");
}

function wantsState(req) {
  const url = String((req && req.url) || "");
  if (url.includes("/api/giveaway/state")) return true;
  return queryFlag(req, "state");
}

function wantsVerify(req) {
  const url = String((req && req.url) || "");
  if (url.includes("/api/giveaway/verify")) return true;
  return queryFlag(req, "verify");
}

module.exports = (req, res) => {
  if (wantsVerify(req)) return handleVerify(req, res);
  if (wantsState(req)) return handleState(req, res);
  if (wantsClaim(req)) return handleClaim(req, res);
  return handleDraw(req, res);
};
