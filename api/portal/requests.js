const db = require("../_lib/db");
const auth = require("../_lib/portal-auth");
const portal = require("../_lib/portal-store");

const TYPES = new Set(["business","ecommerce","portfolio","landing","webapp","healthcare","erp","other"]);
const STATUSES = new Set(["draft","submitted","in_review","quote_sent","accepted","declined","changes_requested","closed"]);

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    const user = await auth.requireUser(req);

    if (req.method === "GET") {
      const url = new URL(req.url, "http://localhost");
      const id = url.searchParams.get("id");
      if (id) {
        const rid = auth.assertUuid(id, "request id");
        const result = await db.query("SELECT * FROM portal_quote_requests WHERE id=$1", [rid]);
        const row = result.rows[0];
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        auth.assertOwner(user, row.client_id);
        const files = await db.query("SELECT * FROM portal_request_files WHERE request_id=$1 ORDER BY created_at DESC", [rid]);
        return auth.sendJson(res, 200, { request: portal.publicRequest(row), files: files.rows.map(portal.publicFile) });
      }
      const mine = user.role === "admin" && url.searchParams.get("scope") === "all"
        ? await db.query("SELECT * FROM portal_quote_requests ORDER BY updated_at DESC LIMIT 100")
        : await db.query("SELECT * FROM portal_quote_requests WHERE client_id=$1 ORDER BY updated_at DESC LIMIT 100", [user.id]);
      return auth.sendJson(res, 200, { requests: mine.rows.map(portal.publicRequest) });
    }

    if (req.method === "POST") {
      auth.checkRateLimit(req, "portal-request", 30, 15 * 60 * 1000);
      const body = await auth.parseJson(req, 512 * 1024);
      const id = body.id ? auth.assertUuid(body.id, "request id") : null;
      const websiteType = auth.clean(body.websiteType || "other", 40).toLowerCase();
      if (!TYPES.has(websiteType)) return auth.sendJson(res, 400, { error: "Invalid website type" });
      const answers = Array.isArray(body.answers) ? body.answers.slice(0, 300).map((a) => ({
        fieldKey: auth.clean(a && a.fieldKey, 80),
        label: auth.clean(a && a.label, 160),
        type: auth.clean(a && a.type, 40),
        value: typeof (a && a.value) === "string" ? a.value.slice(0, 4000) : Array.isArray(a && a.value) ? a.value.slice(0, 50).map(v => auth.clean(v, 400)) : (a && a.value),
      })) : [];
      const schemaVersion = auth.clean(body.formSchemaVersion || "v1", 20);

      if (id) {
        const existing = await db.query("SELECT * FROM portal_quote_requests WHERE id=$1", [id]);
        const row = existing.rows[0];
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        auth.assertOwner(user, row.client_id);
        if (row.status !== "draft" && user.role !== "admin") return auth.sendJson(res, 409, { error: "Only drafts can be edited" });
        const nextStatus = body.submit ? "submitted" : row.status;
        if (nextStatus !== "draft" && !user.email_verified_at) return auth.sendJson(res, 403, { error: "Verify your email before submitting", code: "EMAIL_NOT_VERIFIED" });
        if (!STATUSES.has(nextStatus)) return auth.sendJson(res, 400, { error: "Invalid status" });
        const result = await db.query(
          `UPDATE portal_quote_requests SET website_type=$2, answers=$3::jsonb, form_schema_version=$4, status=$5,
           submitted_at=CASE WHEN $5='submitted' AND submitted_at IS NULL THEN now() ELSE submitted_at END, updated_at=now()
           WHERE id=$1 RETURNING *`,
          [id, websiteType, JSON.stringify(answers), schemaVersion, nextStatus]
        );
        if (nextStatus !== row.status) await portal.recordStatus(id, row.status, nextStatus, user.id, body.submit ? "Client submitted request" : null);
        await auth.audit("request", id, body.submit ? "submitted" : "updated", user.id, {});
        return auth.sendJson(res, 200, { ok: true, request: portal.publicRequest(result.rows[0]) });
      }

      const ref = await portal.nextReferenceCode();
      const status = body.submit ? "submitted" : "draft";
      if (status === "submitted" && !user.email_verified_at) return auth.sendJson(res, 403, { error: "Verify your email before submitting", code: "EMAIL_NOT_VERIFIED" });
      const result = await db.query(
        `INSERT INTO portal_quote_requests(client_id,reference_code,website_type,status,answers,form_schema_version,submitted_at)
         VALUES($1,$2,$3,$4,$5::jsonb,$6,CASE WHEN $4='submitted' THEN now() ELSE NULL END) RETURNING *`,
        [user.id, ref, websiteType, status, JSON.stringify(answers), schemaVersion]
      );
      const row = result.rows[0];
      await portal.recordStatus(row.id, null, status, user.id, status === "submitted" ? "Request submitted" : "Draft created");
      await auth.audit("request", row.id, "created", user.id, { status });
      return auth.sendJson(res, 201, { ok: true, request: portal.publicRequest(row) });
    }

    return auth.sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
