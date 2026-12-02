const Portal = (() => {
  const $ = (s, r=document) => r.querySelector(s);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[c]));
  async function api(url, opts={}) {
    const res = await fetch(url, { credentials:'same-origin', headers:{'Content-Type':'application/json', ...(opts.headers||{})}, ...opts });
    const body = await res.json().catch(()=>({}));
    if (!res.ok) throw Object.assign(new Error(body.error || 'Request failed'), { status: res.status, body });
    return body;
  }
  async function status() { try { return await api('/api/portal/auth/status'); } catch { return { authenticated:false, user:null }; } }
  function fmtDate(v){ return v ? new Date(v).toLocaleString() : '-'; }
  function param(name){ return new URL(location.href).searchParams.get(name); }
  function setMsg(el, text, ok){ if(!el) return; el.className = 'msg ' + (ok?'ok':'err'); el.textContent = text; el.classList.remove('hidden'); }
  function clearMsg(el){ if(!el) return; el.textContent=''; el.className='msg hidden'; }
  async function requireAuth({admin=false, verified=false}={}) {
    const s = await status();
    if (!s.authenticated) { location.href = '/portal/login?next=' + encodeURIComponent(location.pathname + location.search); return null; }
    if (verified && !s.user.emailVerified) { location.href = '/portal/verify-pending'; return null; }
    if (admin && s.user.role !== 'admin') { location.href = '/portal/dashboard'; return null; }
    return s.user;
  }
  return { $, esc, api, status, fmtDate, param, setMsg, clearMsg, requireAuth };
})();
