const db = require("./db");
const store = require("./store");
const crypto = require("crypto");

const SESSION_COOKIE = "portal_token";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OAUTH_COOKIE = "portal_oauth";

class PortalError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || "PORTAL_ERROR";
  }
}

function sendJson(res, status, data, headers = {}) {
  store.sendJson(res, status, data, headers);
}

function clean(value, max = 200) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

function isUuid(value) {
  return UUID_RE.test(String(value || ""));
}

function assertUuid(value, label) {
  if (!isUuid(value)) throw new PortalError(400, `Invalid ${label}`);
  return String(value).toLowerCase();
}

function parseJson(req, limit) {
  return store.readBody(req, limit);
}

function getCookie(req, name) {
  const header = (req.headers && req.headers.cookie) || "";
  const match = header.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

function base64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64url(value) {
  return Buffer.from(String(value).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return store.hashPassword(password, salt);
}
function verifyPassword(record, password) {
  return store.verifyPassword(record, password);
}

async function getSessionSecret() {
  await db.ensureSchema();
  const settings = await db.query("SELECT value FROM portal_settings WHERE key='session_secret'");
  let secret = settings.rows[0] && settings.rows[0].value && settings.rows[0].value.value;
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    await db.query(
      `INSERT INTO portal_settings(key,value,updated_at) VALUES('session_secret',$1::jsonb,now())
       ON CONFLICT(key) DO NOTHING`, [JSON.stringify({ value: secret })]
    );
  }
  return secret;
}

async function createSessionToken(user) {
  const payload = base64url(JSON.stringify({
    uid: user.id,
    role: user.role,
    exp: Date.now() + SESSION_MAX_AGE * 1000,
  }));
  const sig = crypto.createHmac("sha256", await getSessionSecret()).update(payload).digest("base64url");
  return payload + "." + sig;
}

async function readSession(req) {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac("sha256", await getSessionSecret()).update(parts[0]).digest();
  let actual;
  try { actual = fromBase64url(parts[1]); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(fromBase64url(parts[0]).toString("utf8"));
    if (!payload.exp || payload.exp < Date.now() || !isUuid(payload.uid)) return null;
    const result = await db.query(
      `SELECT id, full_name, email, phone, company, role, is_active, email_verified_at
       FROM portal_users WHERE id=$1`, [payload.uid]
    );
    const user = result.rows[0];
    if (!user || !user.is_active) return null;
    return user;
  } catch { return null; }
}

async function sessionCookie(user) {
  return `${SESSION_COOKIE}=${await createSessionToken(user)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`;
}
function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

async function requireUser(req) {
  const user = await readSession(req);
  if (!user) throw new PortalError(401, "Unauthorized", "UNAUTHORIZED");
  return user;
}
async function requireVerifiedUser(req) {
  const user = await requireUser(req);
  if (!user.email_verified_at) throw new PortalError(403, "Email verification required", "EMAIL_NOT_VERIFIED");
  return user;
}
async function requireAdmin(req) {
  const user = await requireUser(req);
  if (user.role !== "admin") throw new PortalError(403, "Forbidden", "FORBIDDEN");
  return user;
}

function assertOwner(user, rowUserId) {
  if (user.role === "admin") return;
  if (String(rowUserId) !== String(user.id)) throw new PortalError(403, "Forbidden", "FORBIDDEN");
}

function safeUser(user) {
  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    phone: user.phone || "",
    company: user.company || "",
    role: user.role,
    isActive: !!user.is_active,
    emailVerified: !!user.email_verified_at,
  };
}

function normalizeEmail(value) {
  return clean(value, 160).toLowerCase();
}
function validEmail(value) {
  return EMAIL_RE.test(normalizeEmail(value));
}

function assertStrongPassword(value) {
  const pw = String(value == null ? "" : value);
  if (pw.length < 8) throw new PortalError(400, "Password must be at least 8 characters", "WEAK_PASSWORD");
  return pw;
}

function rateLimitKey(req, scope) {
  const ip = clean(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown", 120).split(",")[0].trim();
  return `${scope}:${ip}`;
}

const rateBuckets = new Map();
function checkRateLimit(req, scope, limit, windowMs) {
  const key = rateLimitKey(req, scope);
  const now = Date.now();
  const bucket = rateBuckets.get(key) || [];
  const fresh = bucket.filter((t) => now - t < windowMs);
  if (fresh.length >= limit) throw new PortalError(429, "Too many requests. Try again later.", "RATE_LIMITED");
  fresh.push(now);
  rateBuckets.set(key, fresh);
}

function assertSameOrigin(req) {
  const origin = String(req.headers.origin || "").trim();
  if (!origin) return;
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").trim();
  if (!host) throw new PortalError(403, "Forbidden", "ORIGIN_REQUIRED");
  let originHost = "";
  try { originHost = new URL(origin).host; } catch { throw new PortalError(403, "Forbidden", "BAD_ORIGIN"); }
  if (originHost !== host) throw new PortalError(403, "Forbidden", "BAD_ORIGIN");
}

async function audit(entityType, entityId, action, actorId, details) {
  await db.query(
    `INSERT INTO portal_audit(entity_type,entity_id,action,actor_id,details)
     VALUES($1,$2,$3,$4,$5::jsonb)`,
    [clean(entityType, 80), String(entityId), clean(action, 80), actorId || null, JSON.stringify(details || {})]
  ).catch(() => {});
}

function oauthStateCookie(value, maxAge = 600) {
  const v = value ? encodeURIComponent(value) : "";
  if (!value) return `${OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  return `${OAUTH_COOKIE}=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

module.exports = {
  PortalError, sendJson, clean, isUuid, assertUuid, parseJson, getCookie,
  hashPassword, verifyPassword, createSessionToken, readSession, getAuth: readSession, sessionCookie,
  clearSessionCookie, requireUser, requireVerifiedUser, requireAdmin, assertOwner,
  safeUser, normalizeEmail, validEmail, isEmail: validEmail, assertStrongPassword, checkRateLimit, audit, assertSameOrigin, SESSION_COOKIE, OAUTH_COOKIE, oauthStateCookie,
};
