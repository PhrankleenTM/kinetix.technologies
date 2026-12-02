const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.checkRateLimit(req, "portal-forgot", 8, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 8 * 1024);
    const email = auth.normalizeEmail(body.email);
    if (auth.validEmail(email)) {
      await portal.ensureSeedAdmin();
      const user = await portal.getUserByEmail(email);
      if (user && user.is_active) {
        const token = await portal.createToken(user.id, "reset", 2);
        const base = process.env.PORTAL_BASE_URL || (req.headers.origin || "");
        const resetUrl = `${base}/portal/reset-password?token=${encodeURIComponent(token)}`;
        try {
          const mail = require("../../_lib/mail");
          if (mail.configured()) await mail.sendMail({ subject: "Reset your Kinetix Portal password", text: `Reset your password: ${resetUrl}\n\nThis link expires in 2 hours.` });
        } catch {}
        await auth.audit("user", user.id, "password_reset_requested", user.id, {});
        if (process.env.NODE_ENV !== "production") return auth.sendJson(res, 200, { ok: true, resetUrl });
      }
    }
    return auth.sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
