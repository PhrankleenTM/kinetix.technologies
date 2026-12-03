const db = require("../db");
const auth = require("../portal-auth");
const portal = require("../portal-store");

const TICKET_STATUSES = new Set(["open","in_progress","waiting_on_client","done","reopened"]);
const PRIORITIES = new Set(["Low","Normal","High","Urgent"]);

async function loadTicket(id) {
  const result = await db.query(
    `SELECT t.*, p.name AS project_name FROM portal_tickets t JOIN portal_projects p ON p.id=t.project_id WHERE t.id=$1`, [id]
  );
  return result.rows[0] || null;
}

async function canAccess(user, ticket) {
  return user.role === "admin" || ticket.client_id === user.id;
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
        const tid = auth.assertUuid(id, "ticket id");
        const ticket = await loadTicket(tid);
        if (!ticket) return auth.sendJson(res, 404, { error: "Not found" });
        if (!(await canAccess(user, ticket))) return auth.sendJson(res, 403, { error: "Forbidden" });
        const messages = await db.query(
          `SELECT m.*, u.full_name AS author_name, u.role AS author_role FROM portal_ticket_messages m
           LEFT JOIN portal_users u ON u.id=m.author_id WHERE m.ticket_id=$1 ORDER BY m.created_at ASC`, [tid]
        );
        return auth.sendJson(res, 200, {
          ticket: portal.publicTicket(ticket),
          messages: messages.rows.filter(m => isAdmin || !m.is_internal).map(portal.publicTicketMessage),
        });
      }
      const projectId = url.searchParams.get("projectId");
      const params = isAdmin ? [] : [user.id];
      let where = isAdmin ? "" : "WHERE t.client_id=$1";
      if (projectId) {
        const pid = auth.assertUuid(projectId, "project id");
        params.push(pid);
        where += `${where ? " AND" : "WHERE"} t.project_id=$${params.length}`;
      }
      const result = await db.query(
        `SELECT t.*, p.name AS project_name FROM portal_tickets t JOIN portal_projects p ON p.id=t.project_id
         ${where} ORDER BY t.updated_at DESC LIMIT 200`, params
      );
      return auth.sendJson(res, 200, { tickets: result.rows.map(portal.publicTicket) });
    }

    if (req.method === "POST") {
      const body = await auth.parseJson(req, 128 * 1024);
      const action = body.action || "create";

      if (action === "create") {
        const projectId = auth.assertUuid(body.projectId, "project id");
        const p = await db.query("SELECT * FROM portal_projects WHERE id=$1", [projectId]);
        const project = p.rows[0];
        if (!project) return auth.sendJson(res, 404, { error: "Project not found" });
        if (!isAdmin && project.client_id !== user.id) return auth.sendJson(res, 403, { error: "Forbidden" });
        const title = auth.clean(body.title, 200);
        const description = auth.clean(body.description, 8000);
        if (!title || !description) return auth.sendJson(res, 400, { error: "Title and description are required" });
        const priority = PRIORITIES.has(body.priority) ? body.priority : "Normal";
        const category = auth.clean(body.category, 80) || "Other";
        const insert = await db.query(
          `INSERT INTO portal_tickets(project_id,client_id,ticket_number,title,description,priority,category)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [projectId, project.client_id, portal.nextTicketNumber(), title, description, priority, category]
        );
        const ticket = insert.rows[0];
        const admins = await db.query("SELECT id FROM portal_users WHERE role='admin' AND is_active=true");
        for (const a of admins.rows) await portal.notifyUser(a.id, "ticket_created", `New ticket: ${ticket.ticket_number}`, title, `/portal/admin/tickets?id=${ticket.id}`);
        await auth.audit("ticket", ticket.id, "created", user.id, { projectId });
        return auth.sendJson(res, 201, { ticket: portal.publicTicket({ ...ticket, project_name: project.name }) });
      }

      const tid = auth.assertUuid(body.ticketId || body.id, "ticket id");
      const ticket = await loadTicket(tid);
      if (!ticket) return auth.sendJson(res, 404, { error: "Not found" });
      if (!(await canAccess(user, ticket))) return auth.sendJson(res, 403, { error: "Forbidden" });

      if (action === "reply") {
        const text = auth.clean(body.body, 8000);
        if (!text) return auth.sendJson(res, 400, { error: "Message is required" });
        const internal = isAdmin && !!body.isInternal;
        await db.query(
          `INSERT INTO portal_ticket_messages(ticket_id,author_id,body,is_internal) VALUES($1,$2,$3,$4)`,
          [tid, user.id, text, internal]
        );
        const nextStatus = !isAdmin && ticket.status === "waiting_on_client" ? "in_progress" : ticket.status;
        await db.query("UPDATE portal_tickets SET status=$2, updated_at=now() WHERE id=$1", [tid, nextStatus]);
        if (!internal) {
          if (isAdmin) await portal.notifyUser(ticket.client_id, "ticket_reply", `Update on ${ticket.ticket_number}`, text.slice(0, 240), `/portal/projects?ticket=${tid}`);
          else {
            const admins = await db.query("SELECT id FROM portal_users WHERE role='admin' AND is_active=true");
            for (const a of admins.rows) await portal.notifyUser(a.id, "ticket_reply", `Reply on ${ticket.ticket_number}`, text.slice(0, 240), `/portal/admin/tickets?id=${tid}`);
          }
        }
        await auth.audit("ticket", tid, "reply", user.id, { internal });
        return auth.sendJson(res, 200, { ok: true });
      }

      if (action === "status") {
        const status = body.status;
        if (!TICKET_STATUSES.has(status)) return auth.sendJson(res, 400, { error: "Invalid status" });
        if (!isAdmin && !(status === "done" || status === "reopened")) return auth.sendJson(res, 403, { error: "Forbidden" });
        await db.query("UPDATE portal_tickets SET status=$2, updated_at=now() WHERE id=$1", [tid, status]);
        await auth.audit("ticket", tid, "status_changed", user.id, { from: ticket.status, to: status });
        const target = isAdmin ? ticket.client_id : null;
        if (target) await portal.notifyUser(target, "ticket_status", `Ticket ${ticket.ticket_number} updated`, `Status: ${portal.ticketLabel(status)}`, `/portal/projects?ticket=${tid}`);
        return auth.sendJson(res, 200, { ok: true });
      }

      if (action === "update") {
        if (!isAdmin) return auth.sendJson(res, 403, { error: "Forbidden" });
        const priority = PRIORITIES.has(body.priority) ? body.priority : ticket.priority;
        await db.query(
          `UPDATE portal_tickets SET title=$2, priority=$3, category=$4, updated_at=now() WHERE id=$1`,
          [tid, body.title ? auth.clean(body.title, 200) : ticket.title, priority, body.category ? auth.clean(body.category, 80) : ticket.category]
        );
        await auth.audit("ticket", tid, "updated", user.id, { priority });
        return auth.sendJson(res, 200, { ok: true });
      }

      return auth.sendJson(res, 400, { error: "Unknown action" });
    }

    return auth.sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
