const db = require("./db");
const store = require("./store");
const auth = require("./portal-auth");

async function ensureSeedAdmin() {
  await db.ensureSchema();
  const email = auth.normalizeEmail(process.env.PORTAL_ADMIN_EMAIL || "admin@kinetix.local");
  const existing = await db.query("SELECT id FROM portal_users WHERE role='admin' LIMIT 1");
  if (existing.rows[0]) return;
  const password = process.env.PORTAL_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || "admin12345";
  const name = auth.clean(process.env.PORTAL_ADMIN_NAME || "Kinetix Admin", 120);
  const pw = auth.hashPassword(password);
  await db.query(
    `INSERT INTO portal_users(full_name,email,role,password_hash,password_salt,is_active,email_verified_at)
     VALUES($1,$2,'admin',$3,$4,true,now())
     ON CONFLICT(email) DO UPDATE SET role='admin', is_active=true, email_verified_at=COALESCE(portal_users.email_verified_at,now()), updated_at=now()`,
    [name, email, pw.hash, pw.salt]
  );
}

async function createUser({ fullName, email, phone, company, password }) {
  await ensureSeedAdmin();
  const pw = auth.hashPassword(password);
  const result = await db.query(
    `INSERT INTO portal_users(full_name,email,phone,company,role,password_hash,password_salt,is_active)
     VALUES($1,$2,$3,$4,'client',$5,$6,true)
     RETURNING id, full_name, email, phone, company, role, is_active, email_verified_at`,
    [auth.clean(fullName,120), auth.normalizeEmail(email), auth.clean(phone,40)||null, auth.clean(company,120)||null, pw.hash, pw.salt]
  );
  return result.rows[0];
}

async function getUserByEmail(email) {
  await db.ensureSchema();
  const result = await db.query(
    `SELECT id, full_name, email, phone, company, role, is_active, email_verified_at, password_hash, password_salt
     FROM portal_users WHERE email=$1`, [auth.normalizeEmail(email)]
  );
  return result.rows[0] || null;
}

async function getUserById(id) {
  const result = await db.query(
    `SELECT id, full_name, email, phone, company, role, is_active, email_verified_at
     FROM portal_users WHERE id=$1`, [id]
  );
  return result.rows[0] || null;
}

async function createToken(userId, kind, hours) {
  const raw = require("crypto").randomBytes(32).toString("hex");
  const tokenHash = require("crypto").createHash("sha256").update(raw).digest("hex");
  const expires = new Date(Date.now() + hours * 3600 * 1000);
  await db.query(
    `INSERT INTO portal_tokens(user_id,kind,token_hash,expires_at) VALUES($1,$2,$3,$4)`,
    [userId, kind, tokenHash, expires]
  );
  return raw;
}

async function consumeToken(kind, raw) {
  const tokenHash = require("crypto").createHash("sha256").update(String(raw || "")).digest("hex");
  const result = await db.query(
    `UPDATE portal_tokens SET used_at=now()
     WHERE kind=$1 AND token_hash=$2 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`, [kind, tokenHash]
  );
  return result.rows[0] ? result.rows[0].user_id : null;
}

async function recordStatus(requestId, fromStatus, toStatus, changedBy, note) {
  await db.query(
    `INSERT INTO portal_request_status_history(request_id,from_status,to_status,changed_by,note)
     VALUES($1,$2,$3,$4,$5)`,
    [requestId, fromStatus || null, toStatus, changedBy || null, note || null]
  );
}

async function nextReferenceCode() {
  await db.ensureSchema();
  const result = await db.query("SELECT COUNT(*)::int AS c FROM portal_quote_requests");
  const n = (result.rows[0] ? result.rows[0].c : 0) + 1;
  return "QR-" + String(n).padStart(4, "0");
}

function publicRequest(row) {
  return {
    id: row.id,
    referenceCode: row.reference_code,
    websiteType: row.website_type,
    status: row.status,
    answers: row.answers || [],
    formSchemaVersion: row.form_schema_version,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    clientId: row.client_id,
  };
}

module.exports = {
  ensureSeedAdmin, createUser, getUserByEmail, getUserById, createToken,
  consumeToken, recordStatus, nextReferenceCode, publicRequest,
};
