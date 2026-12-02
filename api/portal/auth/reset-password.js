const db = require("../../_lib/db");
const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.checkRateLimit(req, "portal-reset", 10, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 16 * 1024);
    const password = String(body.password || "");
    if (password.length < 8) return auth.sendJson(res, 400, { error: "Password must be at least 8 characters" });
    const userId = await portal.consumeToken("reset", body.token);
    if (!userId) return auth.sendJson(res, 400, { error: "Invalid or expired reset link" });
    const pw = auth.hashPassword(password);
    await db.query("UPDATE portal_users SET password_hash=$2, password_salt=$3, updated_at=now() WHERE id=$1", [userId, pw.hash, pw.salt]);
    const user = await portal.getUserById(userId);
    await auth.audit("user", userId, "password_reset", userId, {});
    return auth.sendJson(res, 200, { ok: true, user: auth.safeUser(user) }, { "Set-Cookie": await auth.sessionCookie(user) });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
