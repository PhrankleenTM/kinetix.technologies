const Portal = {
  initTheme() {
    const key='kin8ix-theme';
    const sun='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
    const moon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
    const get=()=>{ try{ const s=localStorage.getItem(key); if(s==='light'||s==='dark') return s; }catch(e){} return (window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light'; };
    const apply=(v,persist)=>{
      const t=v==='dark'?'dark':'light';
      document.documentElement.dataset.theme=t;
      if(persist){ try{ localStorage.setItem(key,t);}catch(e){} }
      const b=document.querySelector('.theme-toggle');
      if(b){
        b.innerHTML='<span class="theme-icon" aria-hidden="true">'+(t==='dark'?sun:moon)+'</span>';
        b.setAttribute('aria-pressed', String(t==='dark'));
        b.setAttribute('aria-label', t==='dark'?'Switch to light mode':'Switch to dark mode');
        b.title=t==='dark'?'Switch to light mode':'Switch to dark mode';
      }
    };
    apply(get());
    try{ const mq=window.matchMedia('(prefers-color-scheme: dark)'); const on=(e)=>{ try{ if(localStorage.getItem(key)) return; }catch(err){} apply(e.matches?'dark':'light'); }; if(mq.addEventListener) mq.addEventListener('change', on); }catch(e){}
    return {apply,get,key};
  },
  initNav() {
    const theme = Portal.initTheme();
    const nav = document.querySelector('.portal-nav');
    const links = nav?.querySelector('.portal-nav-links');
    if (!nav || !links) return;
    if (!links.querySelector('.portal-home-link')) {
      const home = document.createElement('a');
      home.className = 'btn link portal-home-link';
      home.href = '/';
      home.textContent = 'Back to website';
      links.insertBefore(home, links.firstChild);
    }
    if(!nav.querySelector('.theme-toggle')){
      const tbtn=document.createElement('button');
      tbtn.type='button'; tbtn.className='btn icon theme-toggle';
      tbtn.addEventListener('click', ()=>{
        const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
        tbtn.classList.add('is-switching');
        setTimeout(()=>{ theme.apply(next, true); tbtn.classList.remove('is-switching'); }, 150);
      });
      nav.appendChild(tbtn);
      theme.apply(document.documentElement.dataset.theme||theme.get());
    }
    if (nav.querySelector('.nav-toggle')) return;
    const burger='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    const close='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn nav-toggle';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Open menu');
    btn.setAttribute('aria-controls', 'portal-menu');
    btn.innerHTML = burger;
    nav.insertBefore(btn, links);
    if (!links.id) links.id = 'portal-menu';
    const setOpen = (open) => {
      const wasOpen = links.classList.contains('open');
      links.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', String(open));
      btn.innerHTML = open ? close : burger;
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      if (!open && wasOpen && links.contains(document.activeElement)) btn.focus();
    };
    btn.addEventListener('click', () => setOpen(!links.classList.contains('open')));
    links.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    links.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !links.classList.contains('open')) return;
      const items = [...links.querySelectorAll('a, button')].filter((el) => !el.disabled);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && links.classList.contains('open')) setOpen(false); });
    document.addEventListener('click', (e) => { if (!nav.contains(e.target)) setOpen(false); });
    window.addEventListener('resize', () => { if (window.innerWidth > 720) setOpen(false); });
  },
  async api(path, opts = {}) {
    const res = await fetch(path, { credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json", ...(opts.headers || {}) }, ...opts });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text || "Request failed" }; }
    if (!res.ok) { const err = new Error(data.error || "Request failed"); err.status = res.status; err.data = data; throw err; }
    return data;
  },
  param(name) { return new URL(location.href).searchParams.get(name); },
  swap(el, html) { if (!el) return; el.innerHTML = html; el.classList.remove('swap-in'); void el.offsetWidth; el.classList.add('swap-in'); },
  busy(el, on, label) {
    if (!el) return;
    if (on) {
      if (!el.dataset.label) el.dataset.label = el.textContent;
      el.classList.add('is-loading');
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
      if (label) el.textContent = label;
    } else {
      el.classList.remove('is-loading');
      el.disabled = false;
      el.removeAttribute('aria-busy');
      if (el.dataset.label) { el.textContent = el.dataset.label; delete el.dataset.label; }
    }
  },
  async withBusy(el, fn, label) {
    const started = Date.now();
    this.busy(el, true, label);
    try { return await fn(); }
    finally {
      const wait = Math.max(0, 350 - (Date.now() - started));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      this.busy(el, false);
    }
  },
  initPageLoader() {
    if (document.querySelector('.page-loader')) return;
    const bar = document.createElement('div');
    bar.className = 'page-loader';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.hasAttribute('data-no-loader')) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      document.body.classList.add('is-navigating');
    });
    addEventListener('pageshow', () => document.body.classList.remove('is-navigating'));
  },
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
  togglePassword(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const type = input.getAttribute('type') === 'password' ? 'text' : 'password';
    input.setAttribute('type', type);
    const toggle = input.parentElement && input.parentElement.querySelector('.eye-toggle');
    if (toggle) toggle.setAttribute('aria-pressed', String(type === 'text'));
    const svg = toggle && toggle.querySelector('svg');
    if (!svg) return;
    let slash = svg.querySelector('.eye-slash');
    if (type === 'text') {
      if (!slash) {
        slash = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        slash.setAttribute('class', 'eye-slash');
        slash.setAttribute('x1', '3');
        slash.setAttribute('y1', '3');
        slash.setAttribute('x2', '21');
        slash.setAttribute('y2', '21');
        svg.appendChild(slash);
      }
      if (toggle) toggle.setAttribute('aria-label', 'Hide password');
    } else {
      if (slash) slash.remove();
      if (toggle) toggle.setAttribute('aria-label', 'Show password');
    }
  },
};

window.togglePassword = (id) => Portal.togglePassword(id);

document.addEventListener('DOMContentLoaded', () => { Portal.initNav(); Portal.initPageLoader(); });
