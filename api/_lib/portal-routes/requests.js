const db = require("../db");
const auth = require("../portal-auth");
const portal = require("../portal-store");
const portalMail = require("../portal-mail");
const schema = require("../quote-schema");

const STATUSES = new Set(["draft","submitted","in_review","quote_sent","accepted","declined","changes_requested","closed"]);

function cleanAnswers(body) {
  const src = body.answers && typeof body.answers === "object" && !Array.isArray(body.answers) ? body.answers : body.answerMap || {};
  if (Array.isArray(body.answers)) {
    const map = {};
    body.answers.forEach(a => { if (a && a.fieldKey) map[a.fieldKey] = a.value; });
    return map;
  }
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    const key = auth.clean(k, 80);
    if (!key) continue;
    if (Array.isArray(v)) out[key] = v.slice(0, 50).map(x => auth.clean(x, 400));
    else if (typeof v === "string") out[key] = v.slice(0, 4000);
    else if (v == null || typeof v === "boolean" || typeof v === "number") out[key] = v;
  }
  return out;
}

function normalize(values) {
  const v = { ...values };
  if (v.websiteType && !v.website_type) v.website_type = v.websiteType;
  return v;
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();

    if (req.method === "GET") {
      const url = new URL(req.url, "http://localhost");
      const id = url.searchParams.get("id");
      const accessToken = url.searchParams.get("accessToken") || "";
      let user = await auth.getAuth(req);
      if (id) {
        const rid = auth.assertUuid(id, "request id");
        const row = await portal.getRequestById(rid);
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        if (!user && accessToken) {
          const uid = await portal.getTokenUser("request_access", accessToken);
          if (uid && uid === row.client_id) user = await portal.getUserById(uid);
        }
        if (!user) return auth.sendJson(res, 401, { error: "Authentication required" });
        auth.assertOwner(user, row.client_id);
        const files = await db.query("SELECT * FROM portal_request_files WHERE request_id=$1 ORDER BY created_at DESC", [rid]);
        return auth.sendJson(res, 200, { request: portal.publicRequest(row), files: files.rows.map(portal.publicFile) });
      }
      if (!user) return auth.sendJson(res, 401, { error: "Authentication required" });
      const mine = user.role === "admin" && url.searchParams.get("scope") === "all"
        ? await db.query("SELECT * FROM portal_quote_requests ORDER BY updated_at DESC LIMIT 100")
        : await db.query("SELECT * FROM portal_quote_requests WHERE client_id=$1 ORDER BY updated_at DESC LIMIT 100", [user.id]);
      return auth.sendJson(res, 200, { requests: mine.rows.map(portal.publicRequest) });
    }

    if (req.method === "POST") {
      auth.checkRateLimit(req, "portal-request", 40, 15 * 60 * 1000);
      const body = await auth.parseJson(req, 512 * 1024);
      const id = body.id ? auth.assertUuid(body.id, "request id") : null;
      const answers = normalize(cleanAnswers(body));
      const websiteType = auth.clean(body.websiteType || answers.website_type || "other", 40).toLowerCase();
      answers.website_type = websiteType;
      const schemaVersion = auth.clean(body.formSchemaVersion || "v2-wizard", 40);
      const submit = !!body.submit;

      if (id) {
        let user = await auth.getAuth(req);
        const accessToken = body.accessToken || "";
        const row = await portal.getRequestById(id);
        if (!row) return auth.sendJson(res, 404, { error: "Not found" });
        if (!user && accessToken) {
          const uid = await portal.getTokenUser("request_access", accessToken);
          if (uid && uid === row.client_id) user = await portal.getUserById(uid);
        }
        if (!user) return auth.sendJson(res, 401, { error: "Authentication required" });
        auth.assertOwner(user, row.client_id);
        if (row.status !== "draft" && user.role !== "admin") return auth.sendJson(res, 409, { error: "Only drafts can be edited" });
        if (submit) {
          const validation = schema.validate(answers, { requireContact: true });
          if (!validation.valid) return auth.sendJson(res, 400, { error: "Please complete required fields", fields: validation.errors });
          if (!user.email_verified_at) return auth.sendJson(res, 403, { error: "Verify your email before submitting", code: "EMAIL_NOT_VERIFIED" });
        }
        const nextStatus = submit ? "submitted" : row.status;
        if (!STATUSES.has(nextStatus)) return auth.sendJson(res, 400, { error: "Invalid status" });
        const result = await db.query(
          `UPDATE portal_quote_requests SET website_type=$2, answers=$3::jsonb, form_schema_version=$4, status=$5,
           submitted_at=CASE WHEN $5='submitted' AND submitted_at IS NULL THEN now() ELSE submitted_at END, updated_at=now()
           WHERE id=$1 RETURNING *`,
          [id, websiteType, JSON.stringify(answers), schemaVersion, nextStatus]
        );
        if (nextStatus !== row.status) await portal.recordStatus(id, row.status, nextStatus, user.id, submit ? "Client submitted request" : null);
        await auth.audit("request", id, submit ? "submitted" : "updated", user.id, {});
        return auth.sendJson(res, 200, { ok: true, request: portal.publicRequest(result.rows[0]) });
      }

      let user = await auth.getAuth(req);
      const guest = !user;
      if (guest) {
        const fullName = auth.clean(body.fullName || answers.full_name, 120);
        const email = auth.clean(body.email || answers.email, 200).toLowerCase();
        const phone = auth.clean(body.phone || answers.phone, 40);
        const company = auth.clean(body.company || answers.company, 120);
        if (submit) {
          answers.full_name = fullName; answers.email = email; answers.phone = phone; answers.company = company;
          const validation = schema.validate(answers, { requireContact: true });
          if (!validation.valid) return auth.sendJson(res, 400, { error: "Please complete required fields", fields: validation.errors });
        } else {
          if (!fullName) return auth.sendJson(res, 400, { error: "Full name is required to save a draft" });
          if (!auth.isEmail(email)) return auth.sendJson(res, 400, { error: "Valid email is required to save a draft" });
        }
        user = await portal.findOrCreateGuestUser({ fullName, email, phone, company });
        answers.full_name = fullName; answers.email = email; answers.phone = phone; answers.company = company;
      } else if (submit) {
        answers.full_name = answers.full_name || user.full_name;
        answers.email = answers.email || user.email;
        answers.phone = answers.phone || user.phone || "";
        answers.company = answers.company || user.company || "";
        const validation = schema.validate(answers, { requireContact: true });
        if (!validation.valid) return auth.sendJson(res, 400, { error: "Please complete required fields", fields: validation.errors });
        if (!user.email_verified_at) return auth.sendJson(res, 403, { error: "Verify your email before submitting", code: "EMAIL_NOT_VERIFIED" });
      }

      const ref = await portal.nextReferenceCode();
      const status = submit ? "submitted" : "draft";
      const result = await db.query(
        `INSERT INTO portal_quote_requests(client_id,reference_code,website_type,status,answers,form_schema_version,submitted_at)
         VALUES($1,$2,$3,$4,$5::jsonb,$6,CASE WHEN $4='submitted' THEN now() ELSE NULL END) RETURNING *`,
        [user.id, ref, websiteType, status, JSON.stringify(answers), schemaVersion]
      );
      const row = result.rows[0];
      await portal.recordStatus(row.id, null, status, user.id, status === "submitted" ? "Request submitted" : "Draft created");
      await auth.audit("request", row.id, "created", user.id, { status, guest });

      let accessLinkSent = false;
      let accessToken = null;
      if (status === "submitted" && !user.email_verified_at) {
        accessToken = await portal.createToken(user.id, "request_access", 24 * 7);
        try { await portalMail.sendRequestAccessEmail(user, accessToken, row); accessLinkSent = true; } catch (e) { await auth.audit("request", row.id, "access_email_failed", user.id, { error: e.message }); }
      }
      if (status === "draft" && guest) {
        accessToken = await portal.createToken(user.id, "request_access", 24 * 7);
      }
      return auth.sendJson(res, 201, { ok: true, request: portal.publicRequest(row), guest, accessLinkSent, accessToken: accessToken || undefined, requiresAccountAccess: guest && status === "submitted" });
    }

    return auth.sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    if (err instanceof auth.PortalError) return auth.sendJson(res, err.status, { error: err.message, code: err.code });
    return auth.sendJson(res, 500, { error: err.message || "Server error" });
  }
};
