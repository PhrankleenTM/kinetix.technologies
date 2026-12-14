/* KIN8IX site behaviour */
(() => {
  const $ = (s, c = document) => c.querySelector(s), $$ = (s, c = document) => [...c.querySelectorAll(s)];
  let cms = (window.__CMS__ && window.__CMS__.content) || {};
  let ui = cms.ui || {};
  let siteEmail = (cms.settings || {}).email || 'hello@kin8ixtechnologies.com.ng';
  document.addEventListener('cms:ready', e => {
    cms = (e.detail && e.detail.content) || cms;
    ui = cms.ui || {};
    siteEmail = (cms.settings || {}).email || 'hello@kin8ixtechnologies.com.ng';
  });

  const THEME_KEY = 'kin8ix-theme';
  const themeMeta = $('meta[name="theme-color"]');
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"/></svg>';
  const getPreferredTheme = () => {
    try { const s = localStorage.getItem(THEME_KEY); if (s === 'light' || s === 'dark') return s; } catch (e) {}
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  };
  const applyTheme = (value, persist) => {
    const theme = value === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    if (themeMeta) themeMeta.setAttribute('content', theme === 'dark' ? '#1C2B5A' : '#F7F2EA');
    if (persist) { try { localStorage.setItem(THEME_KEY, theme); } catch (e) {} }
    const next = theme === 'dark' ? 'Light mode' : 'Dark mode';
    $$('.theme-toggle').forEach(btn => {
      const label = 'Switch to ' + next.toLowerCase();
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      btn.setAttribute('aria-pressed', String(theme === 'dark'));
      const icon = $('.theme-icon', btn);
      if (icon) icon.innerHTML = theme === 'dark' ? SUN : MOON;
    });
  };
  const toggleTheme = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  const makeThemeButton = () => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle desktop-theme';
    btn.innerHTML = '<span class="theme-icon"></span>';
    btn.addEventListener('click', toggleTheme);
    return btn;
  };
  const initialTheme = getPreferredTheme();
  document.documentElement.dataset.theme = initialTheme;
  const navIn = $('.nav-in');
  if (navIn && !$('.desktop-theme')) {
    const btn = makeThemeButton();
    const burger = $('.burger');
    if (burger) navIn.insertBefore(btn, burger); else navIn.appendChild(btn);
  }
  applyTheme(initialTheme);
  try { const mq = window.matchMedia('(prefers-color-scheme: dark)'); const onChange = (e) => { try { if (localStorage.getItem(THEME_KEY)) return; } catch (err) {} applyTheme(e.matches ? 'dark' : 'light'); }; if (mq.addEventListener) mq.addEventListener('change', onChange); } catch (e) {}

  // nav state
  const nav = $('.nav');
  const onScroll = () => nav && nav.classList.toggle('scrolled', scrollY > 24);
  onScroll(); addEventListener('scroll', onScroll, { passive: true });

  // mobile menu
  const burger = $('.burger');
  if (burger) {
    const menu = $('.mobile-menu');
    const set = open => {
      const wasOpen = document.body.classList.contains('menu-open');
      document.body.classList.toggle('menu-open', open);
      burger.setAttribute('aria-expanded', open);
      document.body.style.overflow = open ? 'hidden' : '';
      if (menu) {
        menu.setAttribute('aria-hidden', String(!open));
        if ('inert' in menu) menu.inert = !open;
        if (open) {
          const first = menu.querySelector('a, button');
          if (first) first.focus();
        } else if (wasOpen) {
          burger.focus();
        }
      }
    };
    set(false);
    addEventListener('keydown', e => {
      if (e.key !== 'Tab' || !document.body.classList.contains('menu-open') || !menu) return;
      const items = [...menu.querySelectorAll('a, button')].filter(el => !el.disabled);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    burger.addEventListener('click', () => set(!document.body.classList.contains('menu-open')));
    $$('.mobile-menu a').forEach((a, i) => { a.style.transitionDelay = (80 + i * 45) + 'ms'; a.addEventListener('click', () => set(false)); });
    addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
  }

  // page transition
  const routeBar = document.createElement('div');
  routeBar.className = 'route-progress';
  routeBar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(routeBar);
  const clearLeaving = () => {
    const b = document.body;
    b.classList.remove('is-leaving', 'is-navigating');
    b.style.opacity = '';
    b.style.transition = '';
    b.style.pointerEvents = '';
  };
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || 'noTransition' in a.dataset) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
    if (document.body.classList.contains('is-leaving')) { e.preventDefault(); return; }
    e.preventDefault();
    document.body.classList.add('is-leaving', 'is-navigating');
    setTimeout(() => { location.href = url.href; }, 160);
  });
  window.addEventListener('pagehide', clearLeaving);
  window.addEventListener('pageshow', () => {
    clearLeaving();
    const b = document.body;
    b.style.animation = 'none';
    b.style.opacity = '1';
    requestAnimationFrame(() => { b.style.animation = ''; b.style.opacity = ''; });
  });

  // reveal on scroll
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
  const bindReveals = () => $$('.rv:not(.in), .step:not(.in)').forEach(el => {
    if (!('IntersectionObserver' in window)) { el.classList.add('in'); return; }
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight * 0.95) { el.classList.add('in'); return; }
    io.observe(el);
  });
  bindReveals();
  setTimeout(() => { /* reveal-fallback */ $$('.rv:not(.in), .step:not(.in)').forEach(el => el.classList.add('in')); $$('.fade').forEach(el => { el.style.opacity='1'; el.style.transform='none'; }); }, 1400);

  // count up
  const count = el => {
    if (el.dataset.counted) return;
    el.dataset.counted = '1';
    const end = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0), suf = el.dataset.suffix || '';
    const t0 = performance.now(), dur = 1600;
    const tick = n => { const p = Math.min((n - t0) / dur, 1), e = 1 - Math.pow(1 - p, 3); el.textContent = (end * e).toFixed(dec) + suf; if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  const cio = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { count(e.target); cio.unobserve(e.target); } }), { threshold: 0.6 });
  const bindCounts = () => $$('[data-count]:not([data-counted])').forEach(el => cio.observe(el));
  bindCounts();

  // spotlight on cards
  const bindSpotlight = () => $$('.card:not([data-spot])').forEach(c => {
    c.dataset.spot = '1';
    c.addEventListener('pointermove', e => { const r = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px'); });
  });
  bindSpotlight();

  // work filters
  const initWorkFilters = () => {
    const chips = $$('.chip[data-filter]');
    if (!chips.length) return;
    const cards = $$('.pcard[data-cat]'), empty = $('.empty');
    const active = chips.find(c => c.classList.contains('active')) || chips[0];
    const apply = (ch) => {
      chips.forEach(c => { c.classList.toggle('active', c === ch); c.setAttribute('aria-pressed', c === ch); });
      const f = ch.dataset.filter; let n = 0;
      cards.forEach(c => { const show = f === 'all' || (c.dataset.cat || '').split(' ').includes(f); c.hidden = !show; if (show) n++; });
      if (empty) empty.classList.toggle('show', n === 0);
    };
    chips.forEach(ch => {
      if (ch.dataset.bound) return;
      ch.dataset.bound = '1';
      ch.addEventListener('click', () => apply(ch));
    });
    apply(active);
  };
  initWorkFilters();
  document.addEventListener('cms:ready', () => { bindReveals(); bindCounts(); bindSpotlight(); initWorkFilters(); });

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const postJson = async (url, payload) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'Request failed.');
    return data;
  };
  const honeypot = f => {
    let h = $('input[name="website"]', f);
    if (!h) {
      h = document.createElement('input');
      h.type = 'text';
      h.name = 'website';
      h.tabIndex = -1;
      h.autocomplete = 'off';
      h.setAttribute('aria-hidden', 'true');
      h.style.position = 'absolute';
      h.style.left = '-9999px';
      f.appendChild(h);
    }
    return h;
  };

  $$('form.nl-form').forEach(f => f.addEventListener('submit', async e => {
    e.preventDefault();
    const i = $('input[type="email"]', f) || $('input', f), m = $('.nl-msg', f.parentElement), btn = $('button[type="submit"]', f), v = i.value.trim();
    if (!emailPattern.test(v)) { m.textContent = ui.newsletterInvalid || 'Please enter a valid email address.'; m.classList.add('error'); return; }
    if (!i.name) i.name = 'email';
    const hp = honeypot(f);
    m.classList.remove('error');
    m.textContent = ui.newsletterSending || 'Sending...';
    if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
    try {
      await postJson('/api/newsletter', { email: v, website: hp.value, page: location.pathname });
      m.textContent = ui.newsletterSuccess || 'You are on the list. Thank you.';
      i.value = '';
    } catch (err) {
      m.textContent = err.message || ui.newsletterError || 'Could not complete signup right now.';
      m.classList.add('error');
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
    }
  }));

  const cf = $('#contact-form');
  if (cf) cf.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(cf)), msg = $('#form-msg'), btn = $('button[type="submit"]', cf);
    if (!String(d.name || '').trim() || !emailPattern.test(String(d.email || '').trim()) || !String(d.message || '').trim()) {
      msg.textContent = ui.contactInvalid || 'Please complete all required fields.';
      msg.classList.add('show', 'error');
      const bad = !String(d.name || '').trim() ? '[name="name"]' : !emailPattern.test(String(d.email || '').trim()) ? '[name="email"]' : '[name="message"]';
      const field = cf.querySelector(bad);
      if (field) field.focus();
      return;
    }
    const hp = honeypot(cf);
    msg.classList.remove('error');
    msg.classList.add('show');
    msg.textContent = ui.contactSending || 'Sending your message...';
    if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
    try {
      await postJson('/api/contact', { ...d, website: hp.value, page: location.pathname });
      msg.textContent = ui.contactSuccess || 'Thank you — your message has been sent.';
      cf.reset();
    } catch (err) {
      msg.textContent = (err.message || ui.contactError || 'Could not send your message right now.') + ` If you prefer, email ${siteEmail}.`;
      msg.classList.add('error');
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
    }
  });

  // reading progress
  const bar = $('.progress');
  if (bar) { const u = () => { const h = document.documentElement; bar.style.width = Math.min(100, scrollY / (h.scrollHeight - innerHeight) * 100) + '%'; }; addEventListener('scroll', u, { passive: true }); u(); }

  // year
  $$('.yr-now').forEach(e => e.textContent = new Date().getFullYear());
})();
