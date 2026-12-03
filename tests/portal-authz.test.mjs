import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("portal authz helpers exist", () => {
  const src = fs.readFileSync(new URL("../api/_lib/portal-auth.js", import.meta.url), "utf8");
  for (const token of ["requireUser", "requireAdmin", "requireVerifiedUser", "assertOwner", "checkRateLimit", "audit"]) {
    assert.match(src, new RegExp(token));
  }
});

test("admin requests use requireAdmin", () => {
  const src = fs.readFileSync(new URL("../api/_lib/portal-routes/admin/requests.js", import.meta.url), "utf8");
  assert.match(src, /requireAdmin/);
});

test("request owner checks present", () => {
  const src = fs.readFileSync(new URL("../api/_lib/portal-routes/requests.js", import.meta.url), "utf8");
  assert.match(src, /assertOwner/);
});
