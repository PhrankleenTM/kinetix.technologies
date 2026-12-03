const auth = require("./portal-auth");
const crypto = require("crypto");

function configured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}
function redirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000";
  const proto = req.headers["x-forwarded-proto"] || (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}/api/portal/auth/google/callback`;
}
function authUrl(req, state) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID);
  u.searchParams.set("redirect_uri", redirectUri(req));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", "openid email profile");
  u.searchParams.set("state", state);
  u.searchParams.set("prompt", "select_account");
  return u.toString();
}
async function exchangeCode(req, code) {
  const body = new URLSearchParams({
    code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri(req), grant_type: "authorization_code",
  });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new auth.PortalError(400, data.error_description || "Google sign-in failed");
  return data;
}
async function fetchProfile(accessToken) {
  const r = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${accessToken}` } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.email) throw new auth.PortalError(400, "Google profile unavailable");
  return data;
}
function makeState(next) {
  const payload = JSON.stringify({ n: String(next || "/portal/dashboard"), t: Date.now(), r: crypto.randomBytes(8).toString("hex") });
  return Buffer.from(payload).toString("base64url");
}
function readState(state) {
  try {
    const p = JSON.parse(Buffer.from(String(state || ""), "base64url").toString("utf8"));
    if (!p.t || Date.now() - p.t > 10 * 60 * 1000) return null;
    return String(p.n || "/portal/dashboard");
  } catch { return null; }
}
module.exports = { configured, redirectUri, authUrl, exchangeCode, fetchProfile, makeState, readState };
