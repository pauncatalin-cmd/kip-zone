const { handleDraw } = require("../_lib/giveaway");
const { handleClaim } = require("../_lib/claim");

function wantsClaim(req) {
  const url = String((req && req.url) || "");
  if (url.includes("/api/giveaway/claim") && !url.includes("claim-chat")) return true;
  const query = req && req.query;
  if (query && (query.claim === "1" || (Array.isArray(query.claim) && query.claim[0] === "1"))) return true;
  return /(?:\?|&)claim=1(?:&|$)/.test(url);
}

module.exports = (req, res) => (wantsClaim(req) ? handleClaim(req, res) : handleDraw(req, res));
