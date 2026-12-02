const auth = require("../../_lib/portal-auth");
module.exports = async function handler(req, res) {
  if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
  return auth.sendJson(res, 200, { ok: true }, { "Set-Cookie": auth.clearSessionCookie() });
};
