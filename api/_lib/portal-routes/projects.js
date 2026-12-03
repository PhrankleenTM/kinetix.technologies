const db = require("../db");
const auth = require("../portal-auth");
const portal = require("../portal-store");

const PROJECT_STATUSES = new Set(["not_started","in_progress","on_hold","completed"]);

function dateOrNull(value){
  if(!value) return null;
  const d = new Date(value);
  if(Number.isNaN(d.getTime())) throw new auth.PortalError(400, "Invalid date", "INVALID_DATE");
  return d.toISOString().slice(0,10);
}

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    const user = await auth.requireUser(req);
    if (!user) return auth.sendJson(res, 401, { error: "Authentication required" });
    const isAdmin = user.role === "admin";
    const url = new URL(req.url, "http://localhost");
    const id = url.searchParams.get("id");

    if (req.method === "GET") {
      if (id) {
        const pid = auth.assertUuid(id, "project id");
        const result = await db.query(
          `SELECT p.*, u.full_name AS client_name, u.email AS client_email
           FROM portal_projects p JOIN portal_users u ON u.id=p.client_id WHERE p.id=$1`, [pid]
        );
        const row = result.rows[0];
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        if (!isAdmin && row.client_id !== user.id) return auth.sendJson(res, 403, { error: "Forbidden" });
        const tickets = await db.query(
          `SELECT t.*, p.name AS project_name FROM portal_tickets t JOIN portal_projects p ON p.id=t.project_id
           WHERE t.project_id=$1 ORDER BY t.updated_at DESC`, [pid]
        );
        return auth.sendJson(res, 200, { project: portal.publicProject(row), tickets: tickets.rows.map(portal.publicTicket) });
      }
      const result = isAdmin
        ? await db.query(`SELECT p.*, u.full_name AS client_name, u.email AS client_email FROM portal_projects p JOIN portal_users u ON u.id=p.client_id ORDER BY p.updated_at DESC LIMIT 200`)
        : await db.query(`SELECT p.* FROM portal_projects p WHERE p.client_id=$1 ORDER BY p.updated_at DESC`, [user.id]);
      return auth.sendJson(res, 200, { projects: result.rows.map(portal.publicProject) });
    }

    if (req.method === "POST") {
      if (!isAdmin) return auth.sendJson(res, 403, { error: "Forbidden" });
      const body = await auth.parseJson(req, 64 * 1024);
      if (body.action === "create") {
        const clientId = auth.assertUuid(body.clientId, "client id");
        const name = auth.clean(body.name, 200);
        if (!name) return auth.sendJson(res, 400, { error: "Project name is required" });
        const requestId = body.requestId ? auth.assertUuid(body.requestId, "request id") : null;
        const quoteId = body.quoteId ? auth.assertUuid(body.quoteId, "quote id") : null;
        const status = PROJECT_STATUSES.has(body.status) ? body.status : "not_started";
        const result = await db.query(
          `INSERT INTO portal_projects(client_id,request_id,quote_id,name,website_type,status,start_date,expected_delivery,live_url,notes)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [clientId, requestId, quoteId, name, auth.clean(body.websiteType, 120) || null, status,
           dateOrNull(body.startDate), dateOrNull(body.expectedDelivery), auth.clean(body.liveUrl, 500) || null, auth.clean(body.notes, 8000) || null]
        );
        await auth.audit("project", result.rows[0].id, "created", user.id, { clientId });
        await portal.notifyUser(clientId, "project_created", "Project created", `${name} is now in your portal.`, `/portal/projects?id=${result.rows[0].id}`);
        return auth.sendJson(res, 201, { project: portal.publicProject(result.rows[0]) });
      }
      const pid = auth.assertUuid(body.id || body.projectId, "project id");
      const existing = await db.query("SELECT * FROM portal_projects WHERE id=$1", [pid]);
      const row = existing.rows[0];
      if (!row) return auth.sendJson(res, 404, { error: "Not found" });
      const status = body.status && PROJECT_STATUSES.has(body.status) ? body.status : row.status;
      await db.query(
        `UPDATE portal_projects SET status=$2, start_date=$3, expected_delivery=$4, live_url=$5, notes=$6, updated_at=now() WHERE id=$1`,
        [pid, status, body.startDate !== undefined ? dateOrNull(body.startDate) : row.start_date,
         body.expectedDelivery !== undefined ? dateOrNull(body.expectedDelivery) : row.expected_delivery,
         body.liveUrl !== undefined ? auth.clean(body.liveUrl, 500) : row.live_url,
         body.notes !== undefined ? auth.clean(body.notes, 8000) : row.notes]
      );
      await auth.audit("project", pid, "updated", user.id, { status });
      if (status !== row.status) await portal.notifyUser(row.client_id, "project_status", "Project updated", `${row.name} is now ${portal.projectLabel(status)}.`, `/portal/projects?id=${pid}`);
      return auth.sendJson(res, 200, { ok: true });
    }

    return auth.sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
