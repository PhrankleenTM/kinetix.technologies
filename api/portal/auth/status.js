const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") return auth.sendJson(res, 405, { error: "Method not allowed" });
    await portal.ensureSeedAdmin();
    const user = await auth.readSession(req);
    return auth.sendJson(res, 200, { authenticated: !!user, user: user ? auth.safeUser(user) : null });
  } catch (err) {
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
