const Portal = {
  async api(path, opts = {}) {
    const res = await fetch(path, { credentials: "include", headers: { "Content-Type": "application/json", ...(opts.headers || {}) }, ...opts });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text || "Request failed" }; }
    if (!res.ok) { const err = new Error(data.error || "Request failed"); err.status = res.status; err.data = data; throw err; }
    return data;
  },
  param(name) { return new URL(location.href).searchParams.get(name); },
  fmtDate(v) { return v ? new Date(v).toLocaleString() : "?"; },
  setMsg(el, text, ok) { if (!el) return; el.className = "msg " + (ok ? "ok" : "err"); el.textContent = text; el.classList.remove("hidden"); },
  clearMsg(el) { if (!el) return; el.textContent = ""; el.className = "msg hidden"; },
  statusLabel(status) {
    const map = { draft:"Draft", submitted:"Received", in_review:"In review", quote_sent:"Quote ready", accepted:"Accepted", declined:"Declined", changes_requested:"Changes requested", counter_offered:"Counter offer received", closed:"Closed" };
    return map[status] || status;
  },
  quoteLabel(status) {
    const map = { draft:"Draft", sent:"Sent", accepted:"Accepted", declined:"Declined", superseded:"Superseded" };
    return map[status] || status;
  },
  projectLabel(status) {
    const map = { not_started:"Not started", in_progress:"In progress", on_hold:"On hold", completed:"Completed" };
    return map[status] || status;
  },
  ticketLabel(status) {
    const map = { open:"Open", in_progress:"In progress", waiting_on_client:"Waiting on you", done:"Done", reopened:"Reopened" };
    return map[status] || status;
  },
  esc(s) { return this.escape(s); },
  money(v, currency) {
    const n = Number(v) || 0;
    try { return new Intl.NumberFormat("en-NG", { style: "currency", currency: currency || "NGN", maximumFractionDigits: 2 }).format(n); }
    catch { return (currency || "NGN") + " " + n.toFixed(2); }
  },
  formatAmountInput(raw) {
    const s = String(raw ?? "").replace(/,/g, "").replace(/[^\d.]/g, "");
    if (!s) return "";
    const parts = s.split(".");
    const intPart = parts[0].replace(/^0+(?=\d)/, "");
    const whole = (intPart || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    if (parts.length === 1) return whole;
    const dec = parts.slice(1).join("").slice(0, 2);
    return whole + "." + dec;
  },
  parseAmount(raw) {
    const n = Number(String(raw ?? "").replace(/,/g, "").trim());
    return Number.isFinite(n) ? n : 0;
  },
  bindAmountInputs(scope=document) {
    scope.querySelectorAll('input[data-amount]').forEach((input) => {
      if (input.dataset.amountBound) return;
      input.dataset.amountBound = "1";
      input.inputMode = "decimal";
      input.addEventListener("input", () => {
        const pos = input.selectionStart || 0;
        const before = input.value;
        const leftCommas = (before.slice(0, pos).match(/,/g) || []).length;
        const formatted = Portal.formatAmountInput(before);
        input.value = formatted;
        let p = 0, seen = 0;
        while (p < formatted.length && seen < (pos - leftCommas)) { if (formatted[p] !== ",") seen++; p++; }
        input.setSelectionRange(p, p);
      });
      input.value = Portal.formatAmountInput(input.value);
    });
  },
  async requireAuth() { const s = await this.api("/api/portal/auth/status"); if (!s.authenticated) { location.href = "/portal/login?next=" + encodeURIComponent(location.pathname + location.search); return null; } return s.user; },
  async requireAdmin() { const u = await this.requireAuth(); if (!u) return null; if (u.role !== "admin") { location.href = "/portal/dashboard"; return null; } return u; },
  escape(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[c])); },
};
