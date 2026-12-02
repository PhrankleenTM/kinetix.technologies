const db = require("../../_lib/db");
const auth = require("../../_lib/portal-auth");
const portal = require("../../_lib/portal-store");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    const admin = await auth.requireAdmin(req);
    const url = new URL(req.url, "http://localhost");
    const id = url.searchParams.get("id");

    if (req.method === "GET") {
      if (id) {
        const rid = auth.assertUuid(id, "request id");
        const result = await db.query(
          `SELECT r.*, u.full_name, u.email, u.phone, u.company
           FROM portal_quote_requests r JOIN portal_users u ON u.id=r.client_id WHERE r.id=$1`, [rid]
        );
        const row = result.rows[0];
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        const history = await db.query("SELECT * FROM portal_request_status_history WHERE request_id=$1 ORDER BY created_at DESC", [rid]);
        const notes = await db.query(
          `SELECT n.*, u.full_name AS author_name FROM portal_internal_notes n LEFT JOIN portal_users u ON u.id=n.author_id
           WHERE n.entity_type='request' AND n.entity_id=$1 ORDER BY n.created_at DESC`, [rid]
        );
        return auth.sendJson(res, 200, {
          request: { ...portal.publicRequest(row), client: { fullName: row.full_name, email: row.email, phone: row.phone || "", company: row.company || "" } },
          history: history.rows,
          notes: notes.rows.map(n => ({ id: n.id, body: n.body, createdAt: n.created_at, authorName: n.author_name || "Admin" })),
        });
      }
      const rows = await db.query(
        `SELECT r.*, u.full_name, u.email, u.company
         FROM portal_quote_requests r JOIN portal_users u ON u.id=r.client_id
         ORDER BY r.updated_at DESC LIMIT 200`
      );
      return auth.sendJson(res, 200, { requests: rows.rows.map(r => ({ ...portal.publicRequest(r), client: { fullName: r.full_name, email: r.email, company: r.company || "" } })) });
    }

    if (req.method === "POST") {
      const body = await auth.parseJson(req, 64 * 1024);
      const rid = auth.assertUuid(body.id, "request id");
      const existing = await db.query("SELECT * FROM portal_quote_requests WHERE id=$1", [rid]);
      const row = existing.rows[0];
      if (!row) return auth.sendJson(res, 404, { error: "Not found" });
      if (body.status) {
        const next = auth.clean(body.status, 40);
        const allowed = new Set(["draft","submitted","in_review","quote_sent","accepted","declined","changes_requested","closed"]);
        if (!allowed.has(next)) return auth.sendJson(res, 400, { error: "Invalid status" });
        await db.query("UPDATE portal_quote_requests SET status=$2, updated_at=now() WHERE id=$1", [rid, next]);
        await portal.recordStatus(rid, row.status, next, admin.id, auth.clean(body.note, 500) || null);
        await auth.audit("request", rid, "status_changed", admin.id, { from: row.status, to: next });
      }
      if (body.internalNote) {
        await db.query(
          `INSERT INTO portal_internal_notes(entity_type,entity_id,author_id,body) VALUES('request',$1,$2,$3)`,
          [rid, admin.id, auth.clean(body.internalNote, 4000)]
        );
        await auth.audit("request", rid, "internal_note", admin.id, {});
      }
      return auth.sendJson(res, 200, { ok: true });
    }

    return auth.sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
