const auth = require("../_lib/portal-auth");
const db = require("../_lib/db");
const portal = require("../_lib/portal-store");

async function pipe(stream, res) {
  if (typeof stream.pipe === "function") { stream.on("error", () => res.end()); stream.pipe(res); return; }
  const reader = typeof stream.getReader === "function" ? stream.getReader() : null;
  try {
    if (reader) { while (true) { const { done, value } = await reader.read(); if (done) break; if (!res.write(Buffer.from(value))) await new Promise(r => res.once("drain", r)); } }
    else { for await (const chunk of stream) { if (!res.write(Buffer.from(chunk))) await new Promise(r => res.once("drain", r)); } }
  } catch { res.end(); return; } finally { if (reader) reader.releaseLock(); }
  res.end();
}

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") return auth.sendJson(res, 405, { error: "Method not allowed" });
    const user = await auth.requireUser(req);
    const url = new URL(req.url, "http://localhost");
    const fileId = auth.assertUuid(url.searchParams.get("fileId"), "file id");
    const result = await db.query(
      `SELECT f.*, r.client_id FROM portal_request_files f JOIN portal_quote_requests r ON r.id=f.request_id WHERE f.id=$1`, [fileId]
    );
    const row = result.rows[0];
    if (!row) return auth.sendJson(res, 404, { error: "Not found" });
    auth.assertOwner(user, row.client_id);
    const media = await portal.getPortalMedia(row.storage_path);
    if (!media) return auth.sendJson(res, 404, { error: "File not found" });
    const safeName = String(row.file_name || "file").replace(/[^\w.\- ]+/g, "_");
    res.writeHead(200, {
      "Content-Type": media.contentType,
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    });
    await pipe(media.stream, res);
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
