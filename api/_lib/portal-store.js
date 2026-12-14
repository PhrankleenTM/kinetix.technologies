const fs = require("fs");
const path = require("path");
const db = require("./db");
const store = require("./store");
const auth = require("./portal-auth");

async function ensureSeedAdmin() {
  await db.ensureSchema();
  const email = auth.normalizeEmail(process.env.PORTAL_ADMIN_EMAIL || "hello@kin8ixtechnologies.com.ng");
  const name = auth.clean(process.env.PORTAL_ADMIN_NAME || "KIN8IX Admin", 120);
  const existing = await db.query("SELECT id FROM portal_users WHERE email=$1 LIMIT 1", [email]);
  let adminId;
  if (existing.rows[0]) {
    adminId = existing.rows[0].id;
    await db.query(
      `UPDATE portal_users SET role='admin', is_active=true, full_name=COALESCE(NULLIF($2,''),full_name), email_verified_at=COALESCE(email_verified_at,now()), updated_at=now() WHERE id=$1`,
      [adminId, name]
    );
  } else {
    const password = process.env.PORTAL_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || "admin12345";
    const pw = auth.hashPassword(password);
    const created = await db.query(
      `INSERT INTO portal_users(full_name,email,role,password_hash,password_salt,is_active,email_verified_at)
       VALUES($1,$2,'admin',$3,$4,true,now())
       ON CONFLICT(email) DO UPDATE SET role='admin', is_active=true, email_verified_at=COALESCE(portal_users.email_verified_at,now()), updated_at=now()
       RETURNING id`,
      [name, email, pw.hash, pw.salt]
    );
    adminId = created.rows[0].id;
  }
  // removed: line that demoted other admins to client
  // await db.query(`UPDATE portal_users SET role='client', updated_at=now() WHERE role='admin' AND id<>$1`, [adminId]);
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

async function findOrCreateGuestUser({ fullName, email, phone, company }) {
  await ensureSeedAdmin();
  const existing = await getUserByEmail(email);
  if (existing) {
    await db.query(`UPDATE portal_users SET full_name=COALESCE(NULLIF($2,''),full_name), phone=COALESCE(NULLIF($3,''),phone), company=COALESCE(NULLIF($4,''),company), updated_at=now() WHERE id=$1`,
      [existing.id, auth.clean(fullName,120), auth.clean(phone,40), auth.clean(company,120)]);
    return getUserById(existing.id);
  }
  const pw = auth.hashPassword(require("crypto").randomBytes(24).toString("hex"));
  const result = await db.query(
    `INSERT INTO portal_users(full_name,email,phone,company,role,password_hash,password_salt,is_active)
     VALUES($1,$2,$3,$4,'client',$5,$6,true)
     RETURNING id, full_name, email, phone, company, role, is_active, email_verified_at`,
    [auth.clean(fullName,120), auth.normalizeEmail(email), auth.clean(phone,40)||null, auth.clean(company,120)||null, pw.hash, pw.salt]
  );
  return result.rows[0];
}

async function getRequestById(id) {
  const result = await db.query("SELECT * FROM portal_quote_requests WHERE id=$1", [id]);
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

async function getTokenUser(kind, raw) {
  const tokenHash = require("crypto").createHash("sha256").update(String(raw || "")).digest("hex");
  const result = await db.query(
    `SELECT user_id FROM portal_tokens WHERE kind=$1 AND token_hash=$2 AND used_at IS NULL AND expires_at > now() LIMIT 1`,
    [kind, tokenHash]
  );
  return result.rows[0] ? result.rows[0].user_id : null;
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

const STATUS_LABELS = { draft:"Draft", submitted:"Received", in_review:"In review", quote_sent:"Quote ready", accepted:"Accepted", declined:"Declined", changes_requested:"Changes requested", counter_offered:"Counter offer received", closed:"Closed" };
function statusLabel(status){ return STATUS_LABELS[status] || status; }
function publicRequest(row) {
  return {
    id: row.id,
    referenceCode: row.reference_code,
    websiteType: row.website_type,
    status: row.status,
    statusLabel: statusLabel(row.status),
    answers: row.answers || [],
    formSchemaVersion: row.form_schema_version,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    clientId: row.client_id,
  };
}

async function savePortalUpload(buffer, name, ext, mime) {
  const safeName = auth.clean(name, 80).replace(/[^a-zA-Z0-9._-]+/g, "-") || "file";
  if (store.blobConfigured()) {
    const key = `portal/uploads/${Date.now()}-${require("crypto").randomBytes(6).toString("hex")}-${safeName}.${ext}`.replace(/\.+/g, ".");
    const blob = await store.blobSdk().put(key, buffer, { access: "private", contentType: mime, allowOverwrite: true, addRandomSuffix: false });
    return { storagePath: key, blobUrl: blob.url || "" };
  }
  const filename = `portal-${Date.now()}-${require("crypto").randomBytes(6).toString("hex")}-${safeName}.${ext}`.replace(/\.+/g, ".");
  fs.mkdirSync(store.UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(store.UPLOAD_DIR, path.basename(filename)), buffer);
  return { storagePath: `local:${path.basename(filename)}`, blobUrl: "" };
}

async function getPortalMedia(storagePath) {
  const value = String(storagePath || "");
  if (value.startsWith("local:")) {
    const file = path.join(store.UPLOAD_DIR, path.basename(value.slice(6)));
    if (!path.basename(value.slice(6)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return { stream: fs.createReadStream(file), contentType: "application/octet-stream" };
  }
  if (store.blobConfigured() && value) {
    const sdk = await store.blobSdk();
    for (const access of ["private", "public"]) {
      try {
        const result = await sdk.get(value, { access, useCache: false });
        if (!result || result.statusCode !== 200) continue;
        return { stream: result.stream, contentType: result.contentType || "application/octet-stream" };
      } catch {}
    }
  }
  return null;
}

function publicFile(row){ return { id: row.id, requestId: row.request_id, originalName: row.original_name, mimeType: row.mime_type, sizeBytes: row.size_bytes, createdAt: row.created_at }; }

function money(n){ const x = Number(n); return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0; }
function publicLineItem(row){ return { id: row.id, quoteId: row.quote_id, title: row.title, description: row.description || "", quantity: money(row.quantity), unitPrice: money(row.unit_price), lineTotal: money(row.line_total), sortOrder: row.sort_order }; }
function publicQuote(row, items=[], messages=[]){ return {
  id: row.id, requestId: row.request_id, version: row.version, status: row.status,
  currency: row.currency || "NGN", subtotal: money(row.subtotal), discountLabel: row.discount_label || "",
  discountAmount: money(row.discount_amount), total: money(row.total), terms: row.terms || "",
  validUntil: row.valid_until, pdfPath: row.pdf_path || "", sentAt: row.sent_at, respondedAt: row.responded_at,
  createdAt: row.created_at, updatedAt: row.updated_at, items: items.map(publicLineItem), messages: messages.map(publicQuoteMessage)
}; }
function publicQuoteMessage(row){ return { id: row.id, quoteId: row.quote_id, authorId: row.author_id, body: row.body, kind: row.kind || "message", amount: row.amount == null ? null : money(row.amount), currency: row.currency || null, counterStatus: row.counter_status || null, createdAt: row.created_at, authorName: row.author_name || null, authorRole: row.author_role || null }; }
async function nextQuoteVersion(requestId){
  const r = await db.query("SELECT COALESCE(MAX(version),0)::int AS v FROM portal_quotes WHERE request_id=$1", [requestId]);
  return (r.rows[0]?.v || 0) + 1;
}
async function getQuoteById(id){
  const q = await db.query("SELECT * FROM portal_quotes WHERE id=$1", [id]);
  const quote = q.rows[0]; if(!quote) return null;
  const items = await db.query("SELECT * FROM portal_quote_line_items WHERE quote_id=$1 ORDER BY sort_order ASC, id ASC", [id]);
  const msgs = await db.query(`SELECT m.*, u.full_name AS author_name, u.role AS author_role FROM portal_quote_messages m LEFT JOIN portal_users u ON u.id=m.author_id WHERE m.quote_id=$1 ORDER BY m.created_at ASC`, [id]);
  return { quote, items: items.rows, messages: msgs.rows };
}
async function notifyUser(userId, type, title, body, link){
  await db.query(`INSERT INTO portal_notifications(user_id,type,title,body,link) VALUES($1,$2,$3,$4,$5)`, [userId, type, title, body || null, link || null]);
}

const PROJECT_LABELS = { not_started:"Not started", in_progress:"In progress", on_hold:"On hold", completed:"Completed" };
const TICKET_LABELS = { open:"Open", in_progress:"In progress", waiting_on_client:"Waiting on you", done:"Done", reopened:"Reopened" };
function projectLabel(status){ return PROJECT_LABELS[status] || status; }
function ticketLabel(status){ return TICKET_LABELS[status] || status; }
function publicProject(row){ return { id: row.id, clientId: row.client_id, requestId: row.request_id, quoteId: row.quote_id, name: row.name, websiteType: row.website_type || "", status: row.status, statusLabel: projectLabel(row.status), startDate: row.start_date, expectedDelivery: row.expected_delivery, liveUrl: row.live_url || "", notes: row.notes || "", createdAt: row.created_at, updatedAt: row.updated_at, clientName: row.client_name || null, clientEmail: row.client_email || null }; }
function publicTicket(row){ return { id: row.id, projectId: row.project_id, projectName: row.project_name || null, ticketNumber: row.ticket_number, title: row.title, description: row.description, priority: row.priority, category: row.category, status: row.status, statusLabel: ticketLabel(row.status), createdAt: row.created_at, updatedAt: row.updated_at }; }
function publicTicketMessage(row){ return { id: row.id, ticketId: row.ticket_id, authorId: row.author_id, body: row.body, isInternal: !!row.is_internal, isSystemEvent: !!row.is_system_event, createdAt: row.created_at, authorName: row.author_name || "System", authorRole: row.author_role || null }; }
function nextTicketNumber(){ return "TKT-" + require("crypto").randomBytes(4).toString("hex").toUpperCase(); }

module.exports = {
  STATUS_LABELS, statusLabel, savePortalUpload, getPortalMedia, publicFile, publicQuote, publicQuoteMessage, publicLineItem, nextQuoteVersion, getQuoteById, notifyUser,
  projectLabel, ticketLabel, publicProject, publicTicket, publicTicketMessage, nextTicketNumber,
  ensureSeedAdmin, createUser, getUserByEmail, getUserById, findOrCreateGuestUser, getRequestById, createToken,
  getTokenUser, consumeToken, recordStatus, nextReferenceCode, publicRequest,
};
