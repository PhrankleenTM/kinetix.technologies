const store = require("./_lib/store");

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      store.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    const body = await store.readBody(req, 64 * 1024);
    const admin = await store.getAdmin();
    if (typeof body.password !== "string" || !store.verifyPassword(admin, body.password)) {
      store.sendJson(res, 401, { ok: false, error: "Incorrect password" });
      return;
    }
    const cookies = [await store.sessionCookie()];
    try {
      const portal = require("./_lib/portal-store");
      const portalAuth = require("./_lib/portal-auth");
      await portal.ensureSeedAdmin();
      const email = portalAuth.normalizeEmail(process.env.PORTAL_ADMIN_EMAIL || "hello@kin8ixtechnologies.com.ng");
      const portalUser = await portal.getUserByEmail(email);
      if (portalUser && portalUser.role === "admin" && portalUser.is_active) {
        cookies.push(await portalAuth.sessionCookie(portalUser));
      }
    } catch (e) {
      console.error("[admin] portal session link failed", e && (e.code || e.message));
    }
    store.sendJson(
      res,
      200,
      { ok: true },
      { "Set-Cookie": cookies },
    );
  } catch (err) {
    store.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
