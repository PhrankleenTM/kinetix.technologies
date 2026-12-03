const auth = require("../../portal-auth");
const portal = require("../../portal-store");
const google = require("../../google-oauth");
const db = require("../../db");

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") return auth.sendJson(res, 405, { error: "Method not allowed" });
    if (!google.configured()) return auth.sendJson(res, 503, { error: "Google sign-in not configured" });
    const url = new URL(req.url, "http://localhost");
    const err = url.searchParams.get("error");
    if (err) { res.writeHead(302, { Location: "/portal/login?error=" + encodeURIComponent(err) }); return res.end(); }
    const state = url.searchParams.get("state") || "";
    const cookieState = auth.getCookie(req, auth.OAUTH_COOKIE) || "";
    if (!state || !cookieState || state !== cookieState) { res.writeHead(302, { Location: "/portal/login?error=invalid_state", "Set-Cookie": auth.oauthStateCookie("", 0) }); return res.end(); }
    const next = google.readState(state) || "/portal/dashboard";
    const code = url.searchParams.get("code");
    if (!code) { res.writeHead(302, { Location: "/portal/login?error=missing_code", "Set-Cookie": auth.oauthStateCookie("", 0) }); return res.end(); }
    const token = await google.exchangeCode(req, code);
    const profile = await google.fetchProfile(token.access_token);
    await portal.ensureSeedAdmin();
    let user = await portal.getUserByEmail(profile.email);
    if (!user) {
      const created = await portal.createUser({ fullName: profile.name || profile.email.split("@")[0], email: profile.email, phone: "", company: "", password: auth.clean(Math.random().toString(36) + Date.now(), 40) });
      await db.query("UPDATE portal_users SET email_verified_at=now(), updated_at=now() WHERE id=$1", [created.id]);
      user = await portal.getUserById(created.id);
      await auth.audit("user", user.id, "google_signup", user.id, { email: user.email });
    } else {
      if (!user.email_verified_at) await db.query("UPDATE portal_users SET email_verified_at=now(), updated_at=now() WHERE id=$1", [user.id]);
      user = await portal.getUserById(user.id);
      await auth.audit("user", user.id, "google_login", user.id, { email: user.email });
    }
    const session = await auth.sessionCookie(user);
    res.writeHead(302, { "Set-Cookie": [session, auth.oauthStateCookie("", 0)], Location: next.startsWith("/") ? next : "/portal/dashboard" });
    res.end();
  } catch (e) {
    res.writeHead(302, { Location: "/portal/login?error=" + encodeURIComponent(e.message || "google_failed"), "Set-Cookie": auth.oauthStateCookie("", 0) });
    res.end();
  }
};
