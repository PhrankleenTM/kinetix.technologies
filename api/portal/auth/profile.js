const db = require("../../_lib/db");
const auth = require("../../_lib/portal-auth");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    if (req.method === "GET") {
      const user = await auth.requireUser(req);
      return auth.sendJson(res, 200, { user: auth.safeUser(user) });
    }
    if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
    const user = await auth.requireUser(req);
    const body = await auth.parseJson(req, 16 * 1024);
    const fullName = auth.clean(body.fullName, 120);
    const phone = auth.clean(body.phone, 40);
    const company = auth.clean(body.company, 120);
    if (!fullName) return auth.sendJson(res, 400, { error: "Full name is required" });
    let pwSql = "";
    const params = [user.id, fullName, phone || null, company || null];
    if (body.password) {
      const password = String(body.password || "");
      if (password.length < 8) return auth.sendJson(res, 400, { error: "Password must be at least 8 characters" });
      const pw = auth.hashPassword(password);
      pwSql = ", password_hash=$5, password_salt=$6";
      params.push(pw.hash, pw.salt);
    }
    const result = await db.query(
      `UPDATE portal_users SET full_name=$2, phone=$3, company=$4${pwSql}, updated_at=now() WHERE id=$1
       RETURNING id, full_name, email, phone, company, role, is_active, email_verified_at`,
      params
    );
    await auth.audit("user", user.id, "profile_updated", user.id, {});
    return auth.sendJson(res, 200, { ok: true, user: auth.safeUser(result.rows[0]) });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
