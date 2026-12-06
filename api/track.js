const store = require("./_lib/store");
const db = require("./_lib/db");

function text(value, max) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
}

function done(res) {
  res.writeHead(204, { "Cache-Control": "no-store" });
  res.end();
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }
  try {
    const body = await store.readBody(req, 16 * 1024);
    if (!db.configured()) return done(res);

    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim();
    const origin = req.headers.origin;
    if (origin && host) {
      try {
        if (new URL(origin).host !== host) return done(res);
      } catch (e) {
        return done(res);
      }
    }

    let path = text(body.path, 300);
    if (!path.startsWith("/") || path.startsWith("//")) path = "/";
    if (/^\/(api|admin|portal)(\/|$)/.test(path)) return done(res);

    const session = text(body.session, 80).replace(/[^a-zA-Z0-9_-]/g, "");
    const referrer = text(body.referrer, 500);
    const userAgent = text(req.headers["user-agent"], 300);

    await db.query(
      "INSERT INTO site_visits(path, referrer, session_id, user_agent) VALUES($1,$2,$3,$4)",
      [path, referrer, session.length >= 8 ? session : null, userAgent],
    );
  } catch (e) {
    // Never break a page load because analytics failed.
  }
  return done(res);
};
