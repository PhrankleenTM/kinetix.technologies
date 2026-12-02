const db = require("../../_lib/db");
const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.checkRateLimit(req, "portal-verify", 20, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 8 * 1024);
    const userId = await portal.consumeToken("verify", body.token);
    if (!userId) return auth.sendJson(res, 400, { error: "Invalid or expired verification link" });
    await db.query("UPDATE portal_users SET email_verified_at=COALESCE(email_verified_at,now()), updated_at=now() WHERE id=$1", [userId]);
    const user = await portal.getUserById(userId);
    await auth.audit("user", userId, "email_verified", userId, {});
    return auth.sendJson(res, 200, { ok: true, user: auth.safeUser(user) }, { "Set-Cookie": await auth.sessionCookie(user) });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
