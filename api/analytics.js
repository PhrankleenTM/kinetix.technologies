const store = require("./_lib/store");
const db = require("./_lib/db");

const DAYS = 30;

function num(value) {
  return Number(value) || 0;
}

function counts(rows) {
  const out = {};
  (rows || []).forEach((row) => {
    out[row.status || row.kind] = num(row.count);
  });
  return out;
}

function dayKey(date) {
  return (
    date.getFullYear() +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(date.getDate()).padStart(2, "0")
  );
}

function fillDays(rows, fields) {
  const byDay = new Map((rows || []).map((row) => [row.day, row]));
  const out = [];
  const today = new Date();
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = dayKey(d);
    const row = byDay.get(key) || {};
    const entry = { day: key };
    fields.forEach((field) => {
      entry[field] = num(row[field]);
    });
    out.push(entry);
  }
  return out;
}

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      store.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    if (!(await store.isAuthed(req))) {
      store.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    if (!db.configured()) {
      store.sendJson(res, 503, { error: "Database not configured" });
      return;
    }

    const [
      trafficTotals,
      trafficPeriod,
      trafficToday,
      trafficDaily,
      topPages,
      sources,
      requestStatus,
      requestDaily,
      recentRequests,
      quoteStatus,
      projectStatus,
      ticketStatus,
      submissions,
      clients,
    ] = await Promise.all([
      db.query("SELECT count(*)::int AS views, count(DISTINCT session_id)::int AS visitors FROM site_visits"),
      db.query(
        "SELECT count(*)::int AS views, count(DISTINCT session_id)::int AS visitors FROM site_visits WHERE created_at >= now() - interval '30 days'",
      ),
      db.query(
        "SELECT count(*)::int AS views, count(DISTINCT session_id)::int AS visitors FROM site_visits WHERE created_at >= current_date",
      ),
      db.query(
        "SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS views, count(DISTINCT session_id)::int AS visitors FROM site_visits WHERE created_at >= current_date - interval '29 days' GROUP BY 1 ORDER BY 1",
      ),
      db.query(
        "SELECT path, count(*)::int AS views, count(DISTINCT session_id)::int AS visitors FROM site_visits WHERE created_at >= now() - interval '30 days' GROUP BY path ORDER BY views DESC LIMIT 8",
      ),
      db.query(
        "SELECT COALESCE(NULLIF(referrer,''),'Direct') AS source, count(*)::int AS views FROM site_visits WHERE created_at >= now() - interval '30 days' GROUP BY 1 ORDER BY views DESC LIMIT 6",
      ),
      db.query("SELECT status, count(*)::int AS count FROM portal_quote_requests GROUP BY status"),
      db.query(
        "SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS count FROM portal_quote_requests WHERE created_at >= current_date - interval '29 days' GROUP BY 1 ORDER BY 1",
      ),
      db.query(
        "SELECT reference_code, status, website_type, created_at FROM portal_quote_requests ORDER BY created_at DESC LIMIT 6",
      ),
      db.query(
        "SELECT status, count(*)::int AS count, COALESCE(sum(total),0)::text AS value FROM portal_quotes GROUP BY status",
      ),
      db.query("SELECT status, count(*)::int AS count FROM portal_projects GROUP BY status"),
      db.query("SELECT status, count(*)::int AS count FROM portal_tickets GROUP BY status"),
      db.query("SELECT kind, count(*)::int AS count FROM cms_submissions GROUP BY kind"),
      db.query(
        "SELECT count(*)::int AS total, sum(CASE WHEN created_at >= now() - interval '30 days' THEN 1 ELSE 0 END)::int AS recent FROM portal_users WHERE role='client'",
      ),
    ]);

    const quoteCounts = counts(quoteStatus.rows);
    let quoteValue = 0;
    let acceptedValue = 0;
    (quoteStatus.rows || []).forEach((row) => {
      const value = num(row.value);
      quoteValue += value;
      if (row.status === "accepted") acceptedValue += value;
    });

    const submissionCounts = counts(submissions.rows);
    const requestCounts = counts(requestStatus.rows);
    const projectCounts = counts(projectStatus.rows);
    const ticketCounts = counts(ticketStatus.rows);
    const openTickets = Object.entries(ticketCounts)
      .filter(([status]) => status !== "done")
      .reduce((sum, [, value]) => sum + value, 0);
    const activeProjects = Object.entries(projectCounts)
      .filter(([status]) => status !== "completed")
      .reduce((sum, [, value]) => sum + value, 0);
    const openRequests = Object.entries(requestCounts)
      .filter(([status]) => !["closed", "declined"].includes(status))
      .reduce((sum, [, value]) => sum + value, 0);

    store.sendJson(res, 200, {
      generatedAt: new Date().toISOString(),
      traffic: {
        totals: trafficTotals.rows[0] || { views: 0, visitors: 0 },
        period: trafficPeriod.rows[0] || { views: 0, visitors: 0 },
        today: trafficToday.rows[0] || { views: 0, visitors: 0 },
        daily: fillDays(trafficDaily.rows, ["views", "visitors"]),
        topPages: topPages.rows || [],
        sources: sources.rows || [],
      },
      requests: {
        total: Object.values(requestCounts).reduce((a, b) => a + b, 0),
        open: openRequests,
        byStatus: requestCounts,
        daily: fillDays(requestDaily.rows, ["count"]),
        recent: recentRequests.rows || [],
      },
      quotes: {
        total: Object.values(quoteCounts).reduce((a, b) => a + b, 0),
        byStatus: quoteCounts,
        value: quoteValue,
        acceptedValue,
      },
      projects: {
        total: Object.values(projectCounts).reduce((a, b) => a + b, 0),
        active: activeProjects,
        byStatus: projectCounts,
      },
      tickets: {
        total: Object.values(ticketCounts).reduce((a, b) => a + b, 0),
        open: openTickets,
        byStatus: ticketCounts,
      },
      submissions: {
        total: Object.values(submissionCounts).reduce((a, b) => a + b, 0),
        contact: submissionCounts.contact || 0,
        newsletter: submissionCounts.newsletter || 0,
      },
      clients: clients.rows[0] || { total: 0, recent: 0 },
    });
  } catch (err) {
    store.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
