(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const busy = (el, on, label) => {
    if (!el) return;
    if (on) {
      if (!el.dataset.label) el.dataset.label = el.textContent;
      el.classList.add("is-loading");
      el.disabled = true;
      el.setAttribute("aria-busy", "true");
      if (label) el.textContent = label;
    } else {
      el.classList.remove("is-loading");
      el.disabled = false;
      el.removeAttribute("aria-busy");
      if (el.dataset.label) { el.textContent = el.dataset.label; delete el.dataset.label; }
    }
  };
  let state = null;
  let activeProjectIndex = null;
  let activeSection = "dashboard";

  const THEME_KEY = "kin8ix-theme";
  const themeMeta = $('meta[name="theme-color"]');
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"/></svg>';
  const getPreferredTheme = () => {
    try {
      const s = localStorage.getItem(THEME_KEY);
      if (s === "light" || s === "dark") return s;
    } catch (e) {}
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };
  const applyTheme = (value, persist) => {
    const theme = value === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    if (themeMeta) themeMeta.setAttribute("content", theme === "dark" ? "#1C2B5A" : "#F7F2EA");
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch (e) {}
    }
    const next = theme === "dark" ? "light mode" : "dark mode";
    $$(".theme-toggle").forEach((btn) => {
      const label = "Switch to " + next;
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-pressed", String(theme === "dark"));
      const icon = $(".theme-icon", btn);
      if (icon) icon.innerHTML = theme === "dark" ? SUN : MOON;
    });
  };
  applyTheme(getPreferredTheme(), false);
  document.addEventListener("DOMContentLoaded", () => {
    $$(".theme-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true);
      });
    });
    applyTheme(document.documentElement.dataset.theme, false);
  });

  const VIZ_NAMES = ["timeline", "browser", "bars", "layout", "grid", "funnel", "spotlight"];
  const PROJECT_TEMPLATE = {
    title: "Untitled project",
    category: "Websites",
    categories: ["websites"],
    year: String(new Date().getFullYear()),
    description: "",
    details: "",
    bullets: [],
    tags: [],
    slug: "",
    slugAuto: true,
    link: "",
    projectUrl: "",
    image: "",
    gallery: [],
    viz: "browser",
  };

  function status(message, kind = "") {
    const el = $("#status");
    el.textContent = message;
    el.className = "status " + kind;
  }

  function openProject(index) {
    activeProjectIndex = index;
    render();
    const editor = $(".project-editor");
    if (editor) editor.scrollIntoView({ behavior: "auto", block: "start" });
  }

  async function api(url, options = {}) {
    let res;
    try {
      res = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        ...options,
      });
    } catch {
      throw new Error("Cannot reach the server. Open /admin on the site to manage content.");
    }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== "/api/login") {
      $("#login").hidden = false;
      $("#app").hidden = true;
      state = null;
      throw new Error("Session expired. Sign in again.");
    }
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }

  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  const esc = (value) =>
    String(value == null ? "" : value).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const fmtNum = (value) => new Intl.NumberFormat().format(Number(value) || 0);
  const fmtCompact = (value) => {
    const n = Number(value) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(n >= 10000000 ? 0 : 1) + "m";
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k";
    return String(Math.round(n));
  };
  const fmtMoney = (value) => {
    try {
      return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 0,
      }).format(Number(value) || 0);
    } catch (e) {
      return "NGN " + fmtNum(value);
    }
  };
  const statusLabel = (value) =>
    String(value || "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

  function readImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function normalizeGallery(value) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => ({
        src: String(entry.src || "").trim(),
        alt: String(entry.alt || "").trim(),
        caption: String(entry.caption || "").trim(),
      }))
      .filter((entry) => /^(https?:\/\/|\/(?!\/))/i.test(entry.src));
  }

  function slugify(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "project";
  }

  function normalizeProjects() {
    const projects = state.work.projects || [];
    const used = new Set();
    projects.forEach((project, i) => {
      if (!project || typeof project !== "object") return;
      project.title = project.title || "Untitled project";
      project.tags = Array.isArray(project.tags) ? project.tags : [];
      project.categories = Array.isArray(project.categories) ? project.categories : [];
      project.bullets = Array.isArray(project.bullets)
        ? project.bullets
        : String(project.bullets || "")
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
      project.gallery = normalizeGallery(project.gallery);
      if (!project.slug) {
        const match = String(project.link || "").match(/\/case-studies\/([^/?#]+)/);
        project.slug = match ? slugify(decodeURIComponent(match[1])) : slugify(project.title);
        project.slugAuto = true;
      }
      if (used.has(project.slug)) project.slug = `${project.slug}-${i + 1}`;
      used.add(project.slug);
      project.link = "/case-studies/" + project.slug;
      const projectUrl = String(project.projectUrl || "").trim();
      project.projectUrl =
        projectUrl && !/^(https?:\/\/|\/)/i.test(projectUrl) ? "https://" + projectUrl : projectUrl;
      if (typeof project.details !== "string") project.details = "";
    });
    state.work.projects = projects.filter((project) => project && typeof project === "object");
    return state.work.projects;
  }

  function syncCaseStudies() {
    const projects = normalizeProjects();
    const existing = Array.isArray(state.caseStudies) ? state.caseStudies : [];
    const cases = [];
    projects.forEach((project, i) => {
      const title = project.title || "Untitled project";
      const tag = `${project.category || "Project"}${project.year ? " · " + project.year : ""}`;
      const next = projects[(i + 1) % projects.length];
      let item = existing.find((x) => x && x.slug === project.slug);
      if (!item) {
        item = {
          slug: project.slug,
          title,
          tag,
          sub: project.description || "",
          image: project.image || "",
          client: title,
          service: project.category || "Project",
          year: project.year || "",
          projectUrl: project.projectUrl || "",
          gallery: normalizeGallery(project.gallery),
          blocks: [],
          next: next ? next.slug : project.slug,
          ctaButton: "Discuss a similar project",
        };
      } else {
        Object.assign(item, {
          title,
          tag,
          sub: project.description || "",
          image: project.image || "",
          client: title,
          service: project.category || "Project",
          year: project.year || "",
          projectUrl: project.projectUrl || "",
          gallery: normalizeGallery(project.gallery),
          next: next ? next.slug : project.slug,
        });
      }
      const blocks =
        Array.isArray(item.blocks) && item.blocks.length ? item.blocks.slice() : [];
      const lead =
        String(project.details || "").trim() ||
        String(project.description || "").trim() ||
        `A ${project.category || "project"} built by KIN8IX Technologies.`;
      const overviewIndex = blocks.findIndex(
        (block) => block && block.eyebrow === "Overview",
      );
      if (overviewIndex >= 0) blocks[overviewIndex] = { eyebrow: "Overview", lead };
      else blocks.unshift({ eyebrow: "Overview", lead });

      const bullets = (project.bullets || []).filter(Boolean);
      const fallbackBullets = bullets.length
        ? bullets
        : (project.tags || []).filter(Boolean);
      const bulletEyebrow = bullets.length ? "Key points" : "Capabilities";
      const bulletIndex = blocks.findIndex(
        (block) =>
          block &&
          (block.eyebrow === "Key points" || block.eyebrow === "Capabilities"),
      );
      if (fallbackBullets.length) {
        const block = { eyebrow: bulletEyebrow, bullets: fallbackBullets };
        if (bulletIndex >= 0) blocks[bulletIndex] = block;
        else blocks.push(block);
      } else if (bulletIndex >= 0) {
        blocks.splice(bulletIndex, 1);
      }

      const briefIndex = blocks.findIndex(
        (block) => block && block.eyebrow === "The brief",
      );
      if (project.description && project.details) {
        const block = { eyebrow: "The brief", paragraphs: [project.description] };
        if (briefIndex >= 0) blocks[briefIndex] = block;
        else blocks.push(block);
      } else if (briefIndex >= 0) {
        blocks.splice(briefIndex, 1);
      }
      item.blocks = blocks;
      cases.push(item);
    });
    state.caseStudies = cases;
  }

  function normalizeSettings() {
    state.settings = state.settings || {};
    state.settings.email = typeof state.settings.email === "string" ? state.settings.email : "";
    const social = state.settings.social && typeof state.settings.social === "object" ? state.settings.social : {};
    const meta = window.KIN8IX_SOCIALS || { order: [], platforms: [] };
    const keys = (meta.order && meta.order.length ? meta.order : Object.keys(social)).slice();
    Object.keys(social).forEach((key) => {
      if (!keys.includes(key)) keys.push(key);
    });
    const next = {};
    keys.forEach((key) => {
      const raw = social[key];
      if (raw && typeof raw === "object") {
        next[key] = { url: String(raw.url || "").trim(), enabled: raw.enabled !== false };
      } else {
        const url = typeof raw === "string" ? raw.trim() : "";
        next[key] = { url, enabled: !!url };
      }
    });
    state.settings.social = next;
  }

  function renderSettings(host) {
    normalizeSettings();
    const meta = window.KIN8IX_SOCIALS || { order: [], platforms: [], icons: {} };
    const group = make("section", "group settings-group");
    group.appendChild(make("h2", "", "Site settings"));
    group.appendChild(make("p", "field-hint", "Contact email and the social icons shown in the footer."));

    const emailField = make("div", "field");
    emailField.appendChild(make("label", "", "Contact email"));
    const email = document.createElement("input");
    email.type = "email";
    email.value = state.settings.email || "";
    email.placeholder = "hello@kin8ixtechnologies.com.ng";
    email.addEventListener("input", () => {
      state.settings.email = email.value.trim();
    });
    emailField.appendChild(email);
    emailField.appendChild(make("p", "field-hint", "Used for every mailto link and email shown on the site."));
    group.appendChild(emailField);

    const socialHead = make("div", "settings-subhead");
    socialHead.appendChild(make("h3", "", "Social links"));
    socialHead.appendChild(make("p", "field-hint", "Turn a platform on and add its full URL. Only enabled links with a URL appear in the footer."));
    group.appendChild(socialHead);

    const list = make("div", "social-settings");
    const order = (meta.order && meta.order.length ? meta.order : Object.keys(state.settings.social || {})).slice();
    Object.keys(state.settings.social || {}).forEach((key) => {
      if (!order.includes(key)) order.push(key);
    });
    order.forEach((key) => {
      const platform = (meta.platforms || []).find((p) => p.key === key) || { key, label: key };
      const entry = state.settings.social[key];
      const row = make("div", "social-row");

      const head = make("div", "social-row-head");
      const iconWrap = make("span", "social-row-icon");
      iconWrap.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${(meta.icons && meta.icons[key]) || ""}</svg>`;
      head.appendChild(iconWrap);
      head.appendChild(make("span", "social-row-label", platform.label));

      const toggle = make("label", "switch");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!entry.enabled;
      cb.addEventListener("change", () => {
        entry.enabled = cb.checked;
        row.classList.toggle("is-off", !cb.checked);
      });
      const track = make("span", "switch-track");
      toggle.append(cb, track);
      head.appendChild(toggle);
      row.appendChild(head);

      const url = document.createElement("input");
      url.type = "url";
      url.value = entry.url || "";
      url.placeholder = `https://${key === "x" ? "x.com" : key + ".com"}`;
      url.addEventListener("input", () => {
        entry.url = url.value.trim();
      });
      row.appendChild(url);
      row.classList.toggle("is-off", !entry.enabled);
      list.appendChild(row);
    });
    group.appendChild(list);
    host.appendChild(group);
  }

  function dayLabel(key) {
    const parts = String(key || "").split("-").map(Number);
    if (parts.length !== 3 || !parts[0]) return key;
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  }

  function shortDate(value) {
    const date = new Date(value);
    return isNaN(date) ? "" : date.toLocaleDateString();
  }

  function sourceLabel(value) {
    if (!value || value === "Direct") return "Direct";
    try {
      return new URL(value).hostname.replace(/^www\./, "");
    } catch (e) {
      return value;
    }
  }

  function statCard(label, value, hint) {
    return `<div class="dash-stat"><span class="dash-stat-label">${esc(label)}</span><strong class="dash-stat-value">${value}</strong>${hint ? `<small class="dash-stat-hint">${esc(hint)}</small>` : ""}</div>`;
  }

  function emptyState(text) {
    return `<p class="dash-empty">${esc(text)}</p>`;
  }

  function lineChart(rows, series) {
    const W = 720;
    const H = 240;
    const pad = { l: 48, r: 16, t: 16, b: 30 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const max = Math.max(
      1,
      ...rows.flatMap((row) => series.map((s) => Number(row[s.key]) || 0)),
    );
    const x = (i) => pad.l + (rows.length > 1 ? (iw * i) / (rows.length - 1) : iw / 2);
    const y = (v) => pad.t + ih * (1 - v / max);
    let grid = "";
    for (let g = 0; g <= 4; g++) {
      const value = (max * g) / 4;
      const yy = y(value);
      grid += `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" class="dash-grid-line"/><text x="${pad.l - 8}" y="${yy + 4}" text-anchor="end" class="dash-axis">${fmtCompact(value)}</text>`;
    }
    const labels = rows
      .map((row, i) =>
        i % 7 === 0 || i === rows.length - 1
          ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="dash-axis">${esc(dayLabel(row.day))}</text>`
          : "",
      )
      .join("");
    const lines = series
      .map((s, si) => {
        const points = rows
          .map((row, i) => `${x(i)},${y(Number(row[s.key]) || 0)}`)
          .join(" ");
        return `<polyline points="${points}" class="dash-series dash-series-${si}"><title>${esc(s.label)}</title></polyline>`;
      })
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" class="dash-svg" role="img" aria-label="Traffic over the last 30 days">${grid}${labels}${lines}</svg>`;
  }

  function barChart(rows, key) {
    const W = 360;
    const H = 180;
    const pad = { l: 34, r: 8, t: 12, b: 24 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const max = Math.max(1, ...rows.map((row) => Number(row[key]) || 0));
    const bw = iw / Math.max(1, rows.length);
    let bars = "";
    rows.forEach((row, i) => {
      const value = Number(row[key]) || 0;
      const h = ih * (value / max);
      bars += `<rect x="${pad.l + i * bw + 1}" y="${pad.t + ih - h}" width="${Math.max(2, bw - 2)}" height="${h}" class="dash-bar"><title>${esc(dayLabel(row.day))}: ${fmtNum(value)}</title></rect>`;
    });
    let grid = "";
    for (let g = 0; g <= 2; g++) {
      const value = (max * g) / 2;
      const yy = pad.t + ih * (1 - g / 2);
      grid += `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" class="dash-grid-line"/><text x="${pad.l - 8}" y="${yy + 4}" text-anchor="end" class="dash-axis">${fmtCompact(value)}</text>`;
    }
    const first = rows[0]
      ? `<text x="${pad.l}" y="${H - 6}" class="dash-axis">${esc(dayLabel(rows[0].day))}</text>`
      : "";
    const last = rows.length
      ? `<text x="${W - pad.r}" y="${H - 6}" text-anchor="end" class="dash-axis">${esc(dayLabel(rows[rows.length - 1].day))}</text>`
      : "";
    return `<svg viewBox="0 0 ${W} ${H}" class="dash-svg" role="img" aria-label="Requests over the last 30 days">${grid}${bars}${first}${last}</svg>`;
  }

  const DONUT_OPACITY = [1, 0.82, 0.64, 0.48, 0.34, 0.22, 0.15];

  function donutChart(items) {
    const list = (items || []).filter((item) => item.value > 0);
    if (!list.length) return emptyState("No data yet.");
    const total = list.reduce((sum, item) => sum + item.value, 0);
    const R = 54;
    const C = 2 * Math.PI * R;
    let offset = 0;
    const circles = list
      .map((item, i) => {
        const len = (item.value / total) * C;
        const circle = `<circle cx="80" cy="80" r="${R}" fill="none" stroke="currentColor" stroke-opacity="${DONUT_OPACITY[i % DONUT_OPACITY.length]}" stroke-width="18" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)"><title>${esc(item.label)}: ${fmtNum(item.value)}</title></circle>`;
        offset += len;
        return circle;
      })
      .join("");
    const legend = list
      .map(
        (item, i) =>
          `<span class="dash-legend-item"><i style="opacity:${DONUT_OPACITY[i % DONUT_OPACITY.length]}"></i>${esc(item.label)} <b>${fmtNum(item.value)}</b></span>`,
      )
      .join("");
    return `<div class="dash-donut"><svg viewBox="0 0 160 160" class="dash-donut-svg" role="img" aria-label="Breakdown"><circle cx="80" cy="80" r="${R}" fill="none" stroke="currentColor" stroke-opacity="0.1" stroke-width="18"/>${circles}<text x="80" y="78" text-anchor="middle" class="dash-donut-total">${fmtNum(total)}</text><text x="80" y="96" text-anchor="middle" class="dash-donut-sub">total</text></svg><div class="dash-legend">${legend}</div></div>`;
  }

  function dashTable(headers, rows, emptyText) {
    if (!rows.length) return emptyState(emptyText);
    return `<div class="dash-table-wrap"><table class="dash-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  }

  async function renderDashboard(host) {
    host.innerHTML = '<div class="dash-loading">Loading dashboard…</div>';
    let data;
    try {
      data = await api("/api/portal/analytics");
    } catch (err) {
      host.innerHTML = `<div class="dash-card">${emptyState("Could not load analytics: " + err.message)}</div>`;
      return;
    }
    if (activeSection !== "dashboard") return;

    const t = data.traffic || {};
    const r = data.requests || {};
    const q = data.quotes || {};
    const p = data.projects || {};
    const k = data.tickets || {};
    const s = data.submissions || {};
    const c = data.clients || {};
    const period = t.period || { views: 0, visitors: 0 };
    const today = t.today || { views: 0, visitors: 0 };
    const totals = t.totals || { views: 0, visitors: 0 };
    const statusItems = (obj) =>
      Object.entries(obj || {}).map(([label, value]) => ({
        label: statusLabel(label),
        value: Number(value) || 0,
      }));
    const topPageRows = (t.topPages || []).map(
      (row) =>
        `<tr><td class="dash-path">${esc(row.path)}</td><td class="num">${fmtNum(row.views)}</td><td class="num">${fmtNum(row.visitors)}</td></tr>`,
    );
    const sourceRows = (t.sources || [])
      .map((row) => `<li><span>${esc(sourceLabel(row.source))}</span><b>${fmtNum(row.views)}</b></li>`)
      .join("");
    const recentRows = (r.recent || []).map(
      (row) =>
        `<tr><td>${esc(row.reference_code || "")}</td><td>${esc(row.website_type || "")}</td><td>${esc(statusLabel(row.status))}</td><td class="num">${esc(shortDate(row.created_at))}</td></tr>`,
    );

    host.innerHTML = `
      <div class="dash">
        <div class="dash-stats">
          ${statCard("Visitors (30 days)", fmtNum(period.visitors), `${fmtNum(today.visitors)} today`)}
          ${statCard("Page views (30 days)", fmtNum(period.views), `${fmtNum(today.views)} today`)}
          ${statCard("Open requests", fmtNum(r.open), `${fmtNum(r.total)} total`)}
          ${statCard("Accepted quote value", fmtMoney(q.acceptedValue), `${fmtMoney(q.value)} quoted`)}
          ${statCard("Active projects", fmtNum(p.active), `${fmtNum(p.total)} total`)}
          ${statCard("Open tickets", fmtNum(k.open), `${fmtNum(k.total)} total`)}
          ${statCard("Contact messages", fmtNum(s.contact), `${fmtNum(s.newsletter)} newsletter signups`)}
          ${statCard("Clients", fmtNum(c.total), `${fmtNum(c.recent)} new in 30 days`)}
          ${statCard("All-time visitors", fmtNum(totals.visitors), `${fmtNum(totals.views)} page views`)}
        </div>
        <div class="dash-grid">
          <section class="dash-card dash-wide">
            <div class="dash-card-head"><h3>Website traffic</h3><div class="dash-legend"><span class="dash-legend-item"><i></i>Page views</span><span class="dash-legend-item"><i style="opacity:.45"></i>Visitors</span></div></div>
            ${lineChart(t.daily || [], [{ key: "views", label: "Page views" }, { key: "visitors", label: "Visitors" }])}
          </section>
          <section class="dash-card dash-wide">
            <div class="dash-card-head"><h3>Quote requests</h3><span class="dash-muted">${fmtNum(r.total)} total</span></div>
            ${barChart(r.daily || [], "count")}
          </section>
          <section class="dash-card"><h3>Requests by status</h3>${donutChart(statusItems(r.byStatus))}</section>
          <section class="dash-card"><h3>Projects</h3>${donutChart(statusItems(p.byStatus))}</section>
          <section class="dash-card"><h3>Tickets</h3>${donutChart(statusItems(k.byStatus))}</section>
          <section class="dash-card"><h3>Quotes</h3>${donutChart(statusItems(q.byStatus))}</section>
          <section class="dash-card dash-wide">
            <div class="dash-card-head"><h3>Top pages</h3><span class="dash-muted">Last 30 days</span></div>
            ${dashTable(["Page", "Views", "Visitors"], topPageRows, "No page views recorded yet.")}
          </section>
          <section class="dash-card">
            <h3>Traffic sources</h3>
            ${sourceRows ? `<ul class="dash-list">${sourceRows}</ul>` : emptyState("No traffic recorded yet.")}
          </section>
          <section class="dash-card">
            <h3>Recent requests</h3>
            ${dashTable(["Ref", "Type", "Status", "Date"], recentRows, "No requests yet.")}
          </section>
        </div>
      </div>`;
  }

  function render() {
    const host = $("#fields");
    host.innerHTML = "";
    const title = $("#section-title");
    const titles = { dashboard: "Dashboard", projects: "Projects", settings: "Site settings" };
    if (title) title.textContent = titles[activeSection] || "Projects";
    const saveBtn = $("#save-btn");
    if (saveBtn) saveBtn.hidden = activeSection === "dashboard";
    if (activeSection === "dashboard") {
      renderDashboard(host);
      return;
    }
    if (activeSection === "settings") {
      renderSettings(host);
      return;
    }
    const projects = normalizeProjects();
    const group = make("section", "group project-manager");
    group.appendChild(make("h2", "", `Projects (${projects.length})`));
    group.appendChild(make("p", "field-hint", "Add a project or click a card to edit its details."));

    const add = make("button", "add-btn", "+ Add project");
    add.type = "button";
    add.addEventListener("click", () => {
      projects.push(JSON.parse(JSON.stringify(PROJECT_TEMPLATE)));
      openProject(projects.length - 1);
    });
    group.appendChild(add);

    const grid = make("div", "project-manager-grid");
    projects.forEach((project, i) => {
      const tile = make("button", "project-tile");
      tile.type = "button";
      const cover = make("div", "project-tile-cover");
      if (project.image) {
        const img = make("img");
        img.src = project.image;
        img.alt = "";
        cover.appendChild(img);
      } else {
        cover.appendChild(make("div", "project-tile-placeholder", "Cover image"));
      }
      tile.appendChild(cover);
      const body = make("div", "project-tile-body");
      body.appendChild(make("div", "project-tile-title", project.title || "Untitled project"));
      body.appendChild(make("div", "project-tile-meta", `${project.category || "Uncategorised"}${project.year ? " · " + project.year : ""}`));
      tile.appendChild(body);
      tile.addEventListener("click", () => openProject(i));
      grid.appendChild(tile);
    });
    group.appendChild(grid);

    const editorHost = make("div");
    group.appendChild(editorHost);
    host.appendChild(group);
    if (activeProjectIndex != null && projects[activeProjectIndex]) renderEditor(activeProjectIndex, editorHost);
  }

  function renderPreview(project, host) {
    host.innerHTML = "";
    const card = make("div", "project-preview-card");
    const cover = make("div", "project-preview-cover");
    if (project.image) {
      const img = make("img"); img.src = project.image; img.alt = ""; cover.appendChild(img);
    } else {
      cover.appendChild(make("div", "project-preview-art", "Cover preview"));
    }
    card.appendChild(cover);
    const body = make("div", "project-preview-body");
    body.appendChild(make("div", "project-preview-meta", `${project.category || ""}${project.year ? " · " + project.year : ""}`));
    body.appendChild(make("h3", "", project.title || "Project name"));
    body.appendChild(make("p", "", project.description || "Project description will appear here."));
    const tags = make("div", "project-preview-tags");
    (project.tags || []).forEach((t) => tags.appendChild(make("span", "tag", t)));
    body.appendChild(tags);
    card.appendChild(body);
    host.appendChild(card);
  }

  function renderEditor(index, host) {
    const projects = state.work.projects;
    const project = projects[index];
    host.innerHTML = "";
    const editor = make("div", "project-editor");
    const head = make("div", "project-editor-head");
    const titleLabel = make("h3", "", project.title || "New project");
    head.appendChild(titleLabel);
    const done = make("button", "btn btn-ghost", "Done editing");
    done.type = "button";
    done.addEventListener("click", () => { activeProjectIndex = null; render(); });
    head.appendChild(done);
    editor.appendChild(head);

    const layout = make("div", "project-editor-grid");
    const form = make("div", "project-form");
    const previewWrap = make("div", "project-preview-wrap");
    const updatePreview = () => renderPreview(project, previewWrap);

    const field = (label, el, hint) => {
      const f = make("div", "field");
      f.appendChild(make("label", "", label));
      f.appendChild(el);
      if (hint) f.appendChild(make("p", "field-hint", hint));
      form.appendChild(f);
    };

    const imageField = make("div", "field project-image-field");
    imageField.appendChild(make("label", "", "Cover image"));
    const imagePreview = make("div", "project-image-preview");
    const setImage = () => {
      imagePreview.innerHTML = "";
      if (project.image) { const img = make("img"); img.src = project.image; img.alt = ""; imagePreview.appendChild(img); }
      else imagePreview.appendChild(make("div", "project-image-placeholder", "Upload a cover image"));
    };
    const url = document.createElement("input");
    url.type = "text"; url.value = project.image || ""; url.placeholder = "/assets/uploads/project-cover.jpg";
    url.addEventListener("input", () => { project.image = url.value; setImage(); updatePreview(); });
    const file = document.createElement("input");
    file.type = "file"; file.accept = "image/png,image/jpeg,image/gif,image/webp";
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      status("Uploading image…");
      try {
        const dataUrl = await readImage(f);
        const res = await api("/api/upload", { method: "POST", body: JSON.stringify({ name: f.name, dataUrl }) });
        project.image = res.path; url.value = res.path; setImage(); updatePreview();
        status("Image uploaded. Click Save changes to publish.", "ok");
      } catch (err) { status(err.message, "err"); }
    });
    imageField.append(imagePreview, url, file);
    form.appendChild(imageField);

    const galleryField = make("div", "field project-gallery-field");
    galleryField.appendChild(make("label", "", "Gallery images"));
    const galleryList = make("div", "project-gallery-list");
    const galleryInput = document.createElement("input");
    galleryInput.type = "file";
    galleryInput.multiple = true;
    galleryInput.accept = "image/png,image/jpeg,image/gif,image/webp";
    const renderGallery = () => {
      galleryList.innerHTML = "";
      if (!project.gallery.length) {
        galleryList.appendChild(make("div", "project-gallery-empty", "No gallery images yet."));
        return;
      }
      project.gallery.forEach((entry, index) => {
        const item = make("div", "gallery-edit-item");
        const img = make("img");
        img.src = entry.src;
        img.alt = "";
        const controls = make("div", "gallery-edit-controls");
        const alt = document.createElement("input");
        alt.type = "text";
        alt.placeholder = "Alt text";
        alt.value = entry.alt || "";
        alt.addEventListener("input", () => { entry.alt = alt.value; });
        const caption = document.createElement("input");
        caption.type = "text";
        caption.placeholder = "Caption (optional)";
        caption.value = entry.caption || "";
        caption.addEventListener("input", () => { entry.caption = caption.value; });
        const actions = make("div", "gallery-edit-actions");
        const up = make("button", "btn btn-ghost", "↑");
        up.type = "button";
        up.disabled = index === 0;
        up.title = "Move up";
        up.addEventListener("click", () => {
          [project.gallery[index - 1], project.gallery[index]] = [project.gallery[index], project.gallery[index - 1]];
          renderGallery();
        });
        const down = make("button", "btn btn-ghost", "↓");
        down.type = "button";
        down.disabled = index === project.gallery.length - 1;
        down.title = "Move down";
        down.addEventListener("click", () => {
          [project.gallery[index + 1], project.gallery[index]] = [project.gallery[index], project.gallery[index + 1]];
          renderGallery();
        });
        const remove = make("button", "btn btn-ghost", "Remove");
        remove.type = "button";
        remove.addEventListener("click", () => { project.gallery.splice(index, 1); renderGallery(); });
        actions.append(up, down, remove);
        controls.append(alt, caption, actions);
        item.append(img, controls);
        galleryList.appendChild(item);
      });
    };
    galleryInput.addEventListener("change", async () => {
      const files = Array.from(galleryInput.files || []);
      if (!files.length) return;
      const remaining = 12 - project.gallery.length;
      if (remaining <= 0) {
        status("Gallery is full (12 images).", "err");
        galleryInput.value = "";
        return;
      }
      const chosen = files.slice(0, remaining);
      const skipped = files.length - chosen.length;
      status(`Uploading ${chosen.length} image${chosen.length === 1 ? "" : "s"}…`);
      try {
        for (const f of chosen) {
          const dataUrl = await readImage(f);
          const res = await api("/api/upload", { method: "POST", body: JSON.stringify({ name: f.name, dataUrl }) });
          project.gallery.push({ src: res.path, alt: f.name.replace(/\.[^.]+$/, ""), caption: "" });
        }
        galleryInput.value = "";
        renderGallery();
        status(
          `${chosen.length} image${chosen.length === 1 ? "" : "s"} added.${skipped ? ` ${skipped} skipped because the gallery is limited to 12.` : ""} Click Save changes to publish.`,
          "ok",
        );
      } catch (err) { status(err.message, "err"); }
    });
    galleryField.append(galleryList, galleryInput, make("p", "field-hint", "Up to 12 images. PNG, JPEG, GIF or WebP, 5 MB or smaller each."));
    form.appendChild(galleryField);
    renderGallery();

    const text = (label, key, area, hint) => {
      const input = document.createElement(area ? "textarea" : "input");
      if (!area) input.type = "text";
      input.value = project[key] || "";
      input.addEventListener("input", () => { project[key] = input.value; updatePreview(); });
      field(label, input, hint);
    };
    const title = document.createElement("input");
    title.type = "text";
    title.value = project.title || "";
    title.addEventListener("input", () => {
      project.title = title.value;
      titleLabel.textContent = project.title || "New project";
      if (project.slugAuto !== false) {
        project.slug = slugify(project.title);
        slug.value = project.slug;
      }
      project.link = "/case-studies/" + project.slug;
      updatePreview();
    });
    field("Project name", title);

    const slug = document.createElement("input");
    slug.type = "text";
    slug.value = project.slug || "";
    slug.addEventListener("input", () => {
      project.slug = slugify(slug.value);
      project.slugAuto = false;
      project.link = "/case-studies/" + project.slug;
    });
    field("Page slug", slug, "Creates /case-studies/" + (project.slug || "your-slug") + ".");

    text(
      "Project URL",
      "projectUrl",
      false,
      "Optional link shown on the case-study page. Use https:// or a /path.",
    );

    text("Category", "category");
    text("Year", "year");
    text("Short description", "description", true);
    text("Full details", "details", true, "Shown on the project detail page.");

    const bullets = document.createElement("textarea");
    bullets.value = (project.bullets || []).join("\n");
    bullets.addEventListener("input", () => {
      project.bullets = bullets.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      updatePreview();
    });
    field("Case-study bullets", bullets, "One bullet per line. Shown on the project detail page.");

    const tags = document.createElement("input");
    tags.type = "text"; tags.value = (project.tags || []).join(", ");
    tags.addEventListener("input", () => { project.tags = tags.value.split(",").map((s) => s.trim()).filter(Boolean); updatePreview(); });
    field("Tags", tags, "Separate tags with commas.");

    const categories = document.createElement("input");
    categories.type = "text"; categories.value = (project.categories || []).join(", ");
    categories.addEventListener("input", () => { project.categories = categories.value.split(",").map((s) => s.trim()).filter(Boolean); });
    field("Filter categories", categories, "Examples: websites, ecommerce, clinic, erp, crm, custom.");

    const viz = document.createElement("select");
    VIZ_NAMES.forEach((n) => { const o = document.createElement("option"); o.value = n; o.textContent = n; viz.appendChild(o); });
    viz.value = project.viz || "browser";
    viz.addEventListener("change", () => { project.viz = viz.value; updatePreview(); });
    field("Fallback illustration", viz, "Used until a cover image is uploaded.");

    const actions = make("div", "project-editor-actions");
    const remove = make("button", "btn btn-ghost", "Remove project");
    remove.type = "button";
    remove.addEventListener("click", () => { projects.splice(index, 1); activeProjectIndex = null; render(); });
    actions.appendChild(remove);
    form.appendChild(actions);

    layout.append(form, previewWrap);
    editor.appendChild(layout);
    host.appendChild(editor);
    setImage();
    updatePreview();
  }

  async function load() {
    state = await api("/api/content");
    state.work = state.work || {};
    state.work.projects = state.work.projects || [];
    normalizeSettings();
    render();
  }

  $$(".sections button[data-section]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSection = btn.dataset.section || "projects";
      $$(".sections button").forEach((b) => b.classList.toggle("active", b === btn));
      activeProjectIndex = null;
      render();
    });
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#login-error").textContent = "";
    const btn = e.target.querySelector('button[type="submit"]');
    busy(btn, true);
    try {
      await api("/api/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) });
      $("#login").hidden = true; $("#app").hidden = false;
      await load();
    } catch (err) { $("#login-error").textContent = err.message; busy(btn, false); }
  });

  $("#save-btn").addEventListener("click", async () => {
    const btn = $("#save-btn");
    busy(btn, true);
    status("Saving…");
    try {
      syncCaseStudies();
      const res = await api("/api/content", { method: "POST", body: JSON.stringify(state) });
      status(res.storage === "local" ? "Saved locally only. Connect Vercel Blob for live site." : "Saved. Site updated.", res.storage === "local" ? "err" : "ok");
    } catch (err) { status(err.message, "err"); }
    finally { busy(btn, false); }
  });

  $("#logout-btn").addEventListener("click", async () => {
    await api("/api/logout", { method: "POST", body: "{}" });
    location.reload();
  });

  $("#export-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "kin8ix-content.json"; a.click();
    URL.revokeObjectURL(a.href);
  });

  $("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      if (!imported || typeof imported !== "object" || Array.isArray(imported)) throw new Error("Invalid backup file");
      state = imported; state.work = state.work || {}; state.work.projects = state.work.projects || [];
      normalizeSettings();
      render(); status("Backup loaded. Click Save to publish.", "ok");
    } catch (err) { status(err.message, "err"); }
  });

  const passwordModal = $("#password-modal");
  let passwordReturnFocus = null;
  const openPasswordModal = () => { passwordReturnFocus = document.activeElement; passwordModal.hidden = false; $("#new-password").value = ""; $("#confirm-password").value = ""; $("#password-error").textContent = ""; $("#new-password").focus(); };
  const closePasswordModal = () => { passwordModal.hidden = true; if (passwordReturnFocus && passwordReturnFocus.focus) passwordReturnFocus.focus(); };
  $("#password-btn").addEventListener("click", openPasswordModal);
  $("#password-cancel").addEventListener("click", closePasswordModal);
  passwordModal.addEventListener("click", (e) => { if (e.target === passwordModal) closePasswordModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !passwordModal.hidden) closePasswordModal(); });
  $("#password-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const a = $("#new-password").value, b = $("#confirm-password").value;
    if (a !== b) { $("#password-error").textContent = "Passwords do not match."; return; }
    const btn = e.target.querySelector('button[type="submit"]');
    busy(btn, true);
    try {
      await api("/api/password", { method: "POST", body: JSON.stringify({ password: a }) });
      closePasswordModal(); status("Password updated.", "ok");
    } catch (err) { $("#password-error").textContent = err.message; }
    finally { busy(btn, false); }
  });

  (async () => {
    try {
      const s = await api("/api/status");
      if (s.authenticated) { $("#login").hidden = true; $("#app").hidden = false; await load(); }
    } catch (err) { status(err.message, "err"); }
  })();
})();

function togglePassword(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const type = input.getAttribute('type') === 'password' ? 'text' : 'password';
  input.setAttribute('type', type);
  const toggle = input.parentElement && input.parentElement.querySelector('.eye-toggle');
  if (toggle) toggle.setAttribute('aria-pressed', String(type === 'text'));
  const svg = toggle && toggle.querySelector('svg');
  if (!svg) return;
  const path = svg.querySelector('path');
  let slash = svg.querySelector('.eye-slash');
  if (type === 'text') {
    path.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
    if (!slash) {
      slash = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      slash.setAttribute('class', 'eye-slash');
      slash.setAttribute('x1', '3');
      slash.setAttribute('y1', '3');
      slash.setAttribute('x2', '21');
      slash.setAttribute('y2', '21');
      svg.appendChild(slash);
    }
    toggle.setAttribute('aria-label', 'Hide password');
  } else {
    if (slash) slash.remove();
    toggle.setAttribute('aria-label', 'Show password');
  }
}
