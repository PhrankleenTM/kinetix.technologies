const auth = require("../../portal-auth");
const store = require("../../store");
module.exports = async function handler(req, res) {
  if (req.method !== "POST") return auth.sendJson(res, 405, { error: "Method not allowed" });
  const cookies = [auth.clearSessionCookie()];
  try {
    const user = await auth.readSession(req);
    if (user && user.role === "admin") cookies.push(store.clearCookie());
  } catch (e) {}
  return auth.sendJson(res, 200, { ok: true }, { "Set-Cookie": cookies });
};
