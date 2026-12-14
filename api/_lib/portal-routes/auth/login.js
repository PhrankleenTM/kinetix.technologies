const auth = require("../../portal-auth");
const portal = require("../../portal-store");
const store = require("../../store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.checkRateLimit(req, "portal-login", 12, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 16 * 1024);
    const email = auth.normalizeEmail(body.email);
    const password = String(body.password || "");
    if (!auth.validEmail(email) || !password) return auth.sendJson(res, 401, { error: "Invalid email or password" });
    await portal.ensureSeedAdmin();
    const user = await portal.getUserByEmail(email);
    if (!user || !user.is_active || !auth.verifyPassword(user, password)) {
      return auth.sendJson(res, 401, { error: "Invalid email or password" });
    }
    await auth.audit("user", user.id, "login", user.id, {});
    const cookies = [await auth.sessionCookie(user)];
    try {
      const primary = auth.normalizeEmail(process.env.PORTAL_ADMIN_EMAIL || "hello@kin8ixtechnologies.com.ng");
      if (user.role === "admin" && user.email === primary) cookies.push(await store.sessionCookie());
    } catch (e) {
      console.error("[portal] cms session link failed", e && (e.code || e.message));
    }
    return auth.sendJson(res, 200, { ok: true, user: auth.safeUser(user) }, { "Set-Cookie": cookies });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
