const auth = require("../../portal-auth");
const portal = require("../../portal-store");
const google = require("../../google-oauth");

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") return auth.sendJson(res, 405, { error: "Method not allowed" });
    if (!google.configured()) return auth.sendJson(res, 503, { error: "Google sign-in not configured" });
    const url = new URL(req.url, "http://localhost");
    const next = url.searchParams.get("next") || "/portal/dashboard";
    const state = google.makeState(next.startsWith("/") ? next : "/portal/dashboard");
    res.writeHead(302, { Location: google.authUrl(req, state), "Set-Cookie": auth.oauthStateCookie(state, 600) });
    res.end();
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
