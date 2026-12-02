const routes = {
  "/api/portal/auth/signup": require("./_lib/portal-routes/auth/signup"),
  "/api/portal/auth/login": require("./_lib/portal-routes/auth/login"),
  "/api/portal/auth/logout": require("./_lib/portal-routes/auth/logout"),
  "/api/portal/auth/status": require("./_lib/portal-routes/auth/status"),
  "/api/portal/auth/verify": require("./_lib/portal-routes/auth/verify"),
  "/api/portal/auth/resend-verification": require("./_lib/portal-routes/auth/resend-verification"),
  "/api/portal/auth/forgot-password": require("./_lib/portal-routes/auth/forgot-password"),
  "/api/portal/auth/reset-password": require("./_lib/portal-routes/auth/reset-password"),
  "/api/portal/auth/profile": require("./_lib/portal-routes/auth/profile"),
  "/api/portal/requests": require("./_lib/portal-routes/requests"),
  "/api/portal/upload": require("./_lib/portal-routes/upload"),
  "/api/portal/media": require("./_lib/portal-routes/media"),
  "/api/portal/admin/requests": require("./_lib/portal-routes/admin/requests"),
};

module.exports = async function portalApi(req, res) {
  const pathname = new URL(req.url || "/", "http://localhost").pathname.replace(/\/+$/, "") || "/";
  const handler = routes[pathname];
  if (!handler) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
    return;
  }
  return handler(req, res);
};
