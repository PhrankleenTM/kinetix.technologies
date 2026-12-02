const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.checkRateLimit(req, "portal-signup", 8, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 32 * 1024);
    const fullName = auth.clean(body.fullName, 120);
    const email = auth.normalizeEmail(body.email);
    const password = String(body.password || "");
    if (!fullName) return auth.sendJson(res, 400, { error: "Full name is required" });
    if (!auth.validEmail(email)) return auth.sendJson(res, 400, { error: "Valid email is required" });
    if (password.length < 8) return auth.sendJson(res, 400, { error: "Password must be at least 8 characters" });
    await portal.ensureSeedAdmin();
    const exists = await portal.getUserByEmail(email);
    if (exists) return auth.sendJson(res, 409, { error: "Account already exists" });
    const user = await portal.createUser({ fullName, email, phone: auth.clean(body.phone, 40), company: auth.clean(body.company, 120), password });
    const token = await portal.createToken(user.id, "verify", 24);
    await auth.audit("user", user.id, "signup", user.id, { email });
    const base = process.env.PORTAL_BASE_URL || (req.headers.origin || "");
    const verifyUrl = `${base}/portal/verify?token=${encodeURIComponent(token)}`;
    try {
      const mail = require("../../_lib/mail");
      if (mail.configured()) await mail.sendMail({ subject: "Verify your Kinetix Portal account", text: `Verify your email: ${verifyUrl}\n\nThis link expires in 24 hours.` });
    } catch {}
    return auth.sendJson(res, 201, { ok: true, user: auth.safeUser(user), verificationRequired: true, verifyUrl: process.env.NODE_ENV === "production" ? undefined : verifyUrl }, { "Set-Cookie": await auth.sessionCookie(user) });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
