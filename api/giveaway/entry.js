const { handleEntry } = require("../_lib/giveaway");
const { handleClaimChat } = require("../_lib/claim");

function wantsClaimChat(req) {
  const url = String((req && req.url) || "");
  if (url.includes("/api/giveaway/claim-chat")) return true;
  const query = req && req.query;
  if (query && (query.claim === "1" || (Array.isArray(query.claim) && query.claim[0] === "1"))) return true;
  return /(?:\?|&)claim=1(?:&|$)/.test(url);
}

module.exports = (req, res) => (wantsClaimChat(req) ? handleClaimChat(req, res) : handleEntry(req, res));
