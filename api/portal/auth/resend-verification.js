const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    const user = await auth.requireUser(req);
    if (user.email_verified_at) return auth.sendJson(res, 200, { ok: true, alreadyVerified: true });
    auth.checkRateLimit(req, "portal-resend-verify", 5, 15 * 60 * 1000);
    const token = await portal.createToken(user.id, "verify", 24);
    const base = process.env.PORTAL_BASE_URL || (req.headers.origin || "");
    const verifyUrl = `${base}/portal/verify?token=${encodeURIComponent(token)}`;
    try {
      const mail = require("../../_lib/mail");
      if (mail.configured()) await mail.sendMail({ subject: "Verify your Kinetix Portal account", text: `Verify your email: ${verifyUrl}` });
    } catch {}
    return auth.sendJson(res, 200, { ok: true, verifyUrl: process.env.NODE_ENV === "production" ? undefined : verifyUrl });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
