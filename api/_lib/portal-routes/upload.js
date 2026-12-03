const auth = require("../portal-auth");
const db = require("../db");
const portal = require("../portal-store");

const ALLOWED = { "image/png":"png","image/jpeg":"jpg","image/webp":"webp","application/pdf":"pdf" };

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    auth.checkRateLimit(req, "portal-upload", 20, 15 * 60 * 1000);
    const body = await auth.parseJson(req, 8 * 1024 * 1024);
    const requestId = auth.assertUuid(body.requestId, "request id");
    const request = await db.query("SELECT id, client_id, status FROM portal_quote_requests WHERE id=$1", [requestId]);
    const row = request.rows[0];
    if (!row) return auth.sendJson(res, 404, { error: "Request not found" });
    let user = await auth.getAuth(req);
    if (!user) {
      const uid = await portal.getTokenUser("request_access", body.accessToken || "");
      if (!uid) return auth.sendJson(res, 401, { error: "Authentication required" });
      user = await portal.getUserById(uid);
    }
    if (!user) return auth.sendJson(res, 401, { error: "Authentication required" });
    if (!user.email_verified_at && user.role !== "admin") return auth.sendJson(res, 403, { error: "Verify your email before uploading", code: "EMAIL_NOT_VERIFIED" });
    auth.assertOwner(user, row.client_id);
    if (row.status !== "draft" && user.role !== "admin") return auth.sendJson(res, 409, { error: "Only draft requests accept new files" });
    const match = typeof body.dataUrl === "string" ? body.dataUrl.match(/^data:([a-z0-9./+\-]+);base64,([A-Za-z0-9+/=]+)$/i) : null;
    if (!match) return auth.sendJson(res, 400, { error: "Invalid file payload" });
    const mime = match[1].toLowerCase();
    const ext = ALLOWED[mime];
    if (!ext) return auth.sendJson(res, 400, { error: "Use PNG, JPEG, WebP, or PDF" });
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > 5 * 1024 * 1024) return auth.sendJson(res, 400, { error: "File must be 5 MB or smaller" });
    const name = auth.clean(body.name || `file.${ext}`, 160) || `file.${ext}`;
    const fieldKey = auth.clean(body.fieldKey || "attachments", 80);
    const stored = await portal.savePortalUpload(buffer, name, ext, mime);
    const result = await db.query(
      `INSERT INTO portal_request_files(request_id,client_id,field_key,storage_path,file_name,mime_type,size_bytes)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [requestId, row.client_id, fieldKey, stored.storagePath, name, mime, buffer.length]
    );
    await auth.audit("request_file", result.rows[0].id, "uploaded", user.id, { requestId, fieldKey });
    return auth.sendJson(res, 201, { ok: true, file: portal.publicFile(result.rows[0]) });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
