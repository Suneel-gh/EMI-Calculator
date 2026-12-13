/* FinTrack Flow — UI core: helpers, charts, sheets, toasts, router, event delegation. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2 = root.FT2 || {};
  const store = FT2.store;
  const $ = (s, el) => (el || document).querySelector(s), $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const A = FT2.A = { month: null, privacy: false, planTab: 'budget', open: {}, filters: { q: '', type: 'all', cat: '', account: '' }, whatIf: { avoid: 30, flex: 0, extra: 0 }, strategy: 'avalanche', loanCat: 'ALL', efMonths: 6, tz: 'Asia/Kolkata', flowTier: '', trends: false };
  FT2.today = () => (FT2.fixedToday || E.todayKey((store.state.settings || {}).tz));
  FT2.curMonth = () => E.monthOf(FT2.today());
  A.month = null;
  const amt = v => '<span class="amt">' + esc(E.inr(v)) + '</span>', amtS = v => '<span class="amt">' + esc(E.short(v)) + '</span>';
  const TIER_COLOR = { loan: 'var(--c-loan)', essential: 'var(--c-ess)', flexible: 'var(--c-flex)', avoidable: 'var(--c-avoid)', saving: 'var(--c-save)', left: 'var(--c-left)' };
  const tone = t => ({ ok: 'ok', over: 'over', watch: 'watch', info: 'info', mute: 'mute', out: 'over' }[t] || 'mute');

  /* ---------- icons (inline SVG, 24px grid) ---------- */
  const IC = {
    story: '<path d="M4 5h11a3 3 0 0 1 3 3v11H7a3 3 0 0 1-3-3V5z"/><path d="M8 9h6M8 13h4"/>', activity: '<path d="M4 7h16M4 12h16M4 17h10"/>', plan: '<path d="M5 19V9M12 19V5M19 19v-7"/>', loans: '<path d="M3 10l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>', more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', eyeoff: '<path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 7.6A17 17 0 0 0 2 12s3.6 6 10 6a9.7 9.7 0 0 0 4-.9"/>',
    chevR: '<path d="M9 5l7 7-7 7"/>', chevD: '<path d="M5 9l7 7 7-7"/>', chevL: '<path d="M15 5l-7 7 7 7"/>', check: '<path d="M5 12.5l4.5 4.5L19 7"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', repeat: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>', trash: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/>', alert: '<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01"/>', bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>', bank: '<path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>', target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>', swap: '<path d="M7 7h13l-3-3M17 17H4l3 3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>', down: '<path d="M12 4v14M6 12l6 6 6-6"/>', up: '<path d="M12 20V6M6 12l6-6 6 6"/>', cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>', spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  };
  FT2.IC = IC; FT2.cache = FT2.cache || {};
  const icon = (n, s) => '<svg class="ic" width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[n] || '') + '</svg>';

  /* ---------- charts (plain markup, no libraries) ---------- */
  function flowBar(segs, total, opts) {
    opts = opts || {}; const sumAll = Math.max(total, E.sum(segs, s => s.spent + s.upcoming), 1);
    const parts = []; segs.forEach(s => {
      if (s.spent > 0) parts.push({ w: s.spent / sumAll * 100, c: TIER_COLOR[s.tier] || s.color, t: s.label + ' · paid ' + E.inr(s.spent), tier: s.tier });
      if (s.upcoming > 0) parts.push({ w: s.upcoming / sumAll * 100, c: TIER_COLOR[s.tier] || s.color, t: s.label + ' · still to pay ' + E.inr(s.upcoming), hatch: true, tier: s.tier });
    });
    const left = total - E.sum(segs, s => s.spent + s.upcoming);
    if (left > 0) parts.push({ w: left / sumAll * 100, c: 'var(--c-left)', t: 'Left ' + E.inr(left), left: true });
    return '<div class="flowbar' + (opts.tall ? ' tall' : '') + '" role="img" aria-label="Income split">' + parts.map(p => '<i style="width:' + p.w.toFixed(2) + '%;--c:' + p.c + '" class="' + (p.hatch ? 'hatch ' : '') + (p.left ? 'left ' : '') + '" title="' + esc(p.t) + '"' + (p.tier && opts.pick ? ' data-act="pickTier" data-tier="' + p.tier + '"' : '') + '></i>').join('') + '</div>';
  }
  function barsChart(values, o) {
    o = o || {}; const W = 320, H = o.h || 92, pad = 4, n = values.length, mx = Math.max(o.max || 0, ...values, 1), bw = (W - pad * 2) / n;
    let s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(o.label || 'chart') + '">';
    if (o.line != null) { const y = H - 14 - (o.line / mx) * (H - 22); s += '<line x1="0" x2="' + W + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="var(--amber)" stroke-width="1" stroke-dasharray="3 3"/>'; }
    values.forEach((v, i) => { const h = Math.max(v > 0 ? 2 : 0, (v / mx) * (H - 22)), x = pad + i * bw + 1, cls = o.today === i ? 'bar today' : o.future != null && i > o.future ? 'bar future' : 'bar'; s += '<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + (H - 14 - h).toFixed(1) + '" width="' + Math.max(1, bw - 2).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1.5"/>'; });
    (o.labels || []).forEach(([i, t]) => { s += '<text x="' + (pad + i * bw + bw / 2).toFixed(1) + '" y="' + (H - 2) + '" text-anchor="middle" class="axis">' + esc(t) + '</text>'; });
    return s + '</svg>';
  }
  function pairBars(rows) { // [{label, a, b}] income vs spent
    const W = 320, H = 110, mx = Math.max(...rows.map(r => Math.max(r.a, r.b)), 1), g = (W - 8) / rows.length;
    let s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Income vs spent by month">';
    rows.forEach((r, i) => { const x = 4 + i * g, bw = g * 0.32, h1 = r.a / mx * (H - 26), h2 = r.b / mx * (H - 26); s += '<rect class="bar in" x="' + (x + g * 0.12).toFixed(1) + '" y="' + (H - 16 - h1).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h1.toFixed(1) + '" rx="2"/><rect class="bar out" x="' + (x + g * 0.12 + bw + 2).toFixed(1) + '" y="' + (H - 16 - h2).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h2.toFixed(1) + '" rx="2"/><text x="' + (x + g / 2 - 2).toFixed(1) + '" y="' + (H - 3) + '" text-anchor="middle" class="axis">' + esc(r.label) + '</text>'; });
    return s + '</svg>';
  }
  function meter(valuePct, o) { // progress with an optional "should be here" marker
    o = o || {}; const v = Math.max(0, Math.min(100, valuePct)), over = valuePct > 100;
    return '<div class="meter ' + (o.tone || '') + '" role="progressbar" aria-valuenow="' + Math.round(valuePct) + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + Math.min(100, v).toFixed(1) + '%;' + (o.color ? '--c:' + o.color : '') + '"></i>' + (o.marker != null ? '<b style="left:' + Math.max(0, Math.min(100, o.marker)).toFixed(1) + '%" title="Where you should be today"></b>' : '') + (over ? '<em></em>' : '') + '</div>';
  }
  function ring(p, label, color) {
    const r = 15, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, p));
    return '<svg class="ring" viewBox="0 0 40 40" width="46" height="46" role="img" aria-label="' + Math.round(p) + ' percent"><circle cx="20" cy="20" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="4"/><circle cx="20" cy="20" r="' + r + '" fill="none" stroke="' + (color || 'var(--c-save)') + '" stroke-width="4" stroke-linecap="round" stroke-dasharray="' + (c * v / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 20 20)"/><text x="20" y="23.5" text-anchor="middle" class="ringt">' + (label != null ? esc(label) : Math.round(v) + '%') + '</text></svg>';
  }
  const chip = (text, t, extra) => '<span class="chip ' + tone(t) + '"' + (extra || '') + '>' + esc(text) + '</span>';
  const dot = tier => '<i class="tdot" style="--c:' + (TIER_COLOR[tier] || 'var(--mute)') + '"></i>';

  /* ---------- toasts & sheets ---------- */
  let toastTimer = 0;
  function toast(msg, o) {
    o = o || {}; const el = $('#toast'); if (!el) return;
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (o.undo ? '<button data-act="undo">Undo</button>' : '');
    el.className = 'toast show' + (o.error ? ' err' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = 'toast'; }, o.undo ? 6000 : 3200);
  }
  const sheet = {
    open(html, o) {
      o = o || {}; const host = $('#sheet'); host.innerHTML = '<div class="sheet-back" data-act="closeSheet"></div><section class="sheet-card' + (o.tall ? ' tall' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(o.title || 'Dialog') + '"><div class="grab"></div>' + html + '</section>';
      host.className = 'sheet open'; document.body.classList.add('noscroll'); const f = $('[autofocus]', host); if (f) setTimeout(() => f.focus(), 60); if (o.onMount) o.onMount(host);
    },
    close() { const host = $('#sheet'); host.className = 'sheet'; host.innerHTML = ''; document.body.classList.remove('noscroll'); },
    isOpen() { return $('#sheet').classList.contains('open'); },
  };

  /* ---------- router (hash = tab name only; sub-views and filters live in memory) ---------- */
  const TABS = ['today', 'spend', 'plan', 'loans', 'money', 'you'];
  const OLD = { story: 'today', activity: 'spend', more: 'you' };
  function parseHref(h) { // accepts old '#/activity?cat=x', '#/story/flow', '#/plan/goals' or '#tab'
    let raw = String(h || '#today').replace(/^#\/?/, ''); const [p, qs] = raw.split('?'), q = {}; (qs || '').split('&').filter(Boolean).forEach(kv => { const [k, v] = kv.split('='); q[k] = decodeURIComponent(v || ''); });
    let path = p.split('/').filter(Boolean); if (!path.length) path = ['today'];
    if (path[0] === 'story' && path[1] === 'flow') path = ['money', 'flow']; else if (path[0] === 'story' && path[1] === 'save') path = ['money', 'save'];
    else path[0] = OLD[path[0]] || path[0];
    if (path[0] === 'spend' && !path[1]) path[1] = q.view || 'entries';
    if (!TABS.includes(path[0])) path = ['today'];
    return { path, q };
  }
  const views = FT2.views = {};
  const acts = FT2.acts = {};
  let lastKey = '';
  FT2.route = { path: ['today'], q: {} };
  function render(keepScroll) {
    const r = FT2.route, top = r.path[0], key = r.path.join('/') + JSON.stringify(r.q);
    const view = views[top] || views.today, main = $('#view'), y = keepScroll && key === lastKey ? window.scrollY : 0;
    main.innerHTML = view(r) + (FT2.footer ? FT2.footer(r) : ''); main.setAttribute('data-view', top);
    $$('.nav [data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === top));
    document.body.classList.toggle('priv', !!A.privacy);
    const pb = $('#privBtn'); if (pb) pb.innerHTML = icon(A.privacy ? 'eyeoff' : 'eye', 20);
    const mo = $('#monthLabel'); if (mo) mo.textContent = E.monthLabel(A.month || FT2.curMonth(), true);
    const mn = $('.monthnav'); if (mn) mn.style.display = top === 'spend' || top === 'plan' ? '' : 'none';
    window.scrollTo(0, y); lastKey = key; if (FT2.afterRender) FT2.afterRender(r);
  }
  FT2.render = render;
  FT2.go = function (h) { const r = parseHref(h); FT2.route = r; sheet.close(); const hash = '#' + r.path[0]; if (location.hash !== hash) { try { history.pushState(null, '', hash); } catch (_) { location.hash = hash; } } render(); window.scrollTo(0, 0); };
  window.addEventListener('popstate', () => { const t = (location.hash || '#today').slice(1); if (TABS.includes(t) && FT2.route.path[0] !== t) { FT2.route = { path: [t], q: {} }; sheet.close(); render(); } });
  document.addEventListener('click', ev => { const a = ev.target.closest('a[href^="#"]'); if (!a) return; const h = a.getAttribute('href'); if (h.length > 1) { ev.preventDefault(); FT2.go(h); } });

  /* ---------- delegation ---------- */
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act]'); if (!el) return;
    const name = el.dataset.act; if (name === 'noop') return;
    if (acts[name]) { ev.preventDefault(); acts[name](el, ev); }
  });
  document.addEventListener('input', ev => { const el = ev.target.closest('[data-input]'); if (el && acts[el.dataset.input]) acts[el.dataset.input](el, ev); });
  document.addEventListener('change', ev => { const el = ev.target.closest('[data-change]'); if (el && acts[el.dataset.change]) acts[el.dataset.change](el, ev); });
  document.addEventListener('submit', ev => { const f = ev.target.closest('form[data-submit]'); if (f && acts[f.dataset.submit]) { ev.preventDefault(); acts[f.dataset.submit](f, ev); } });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && sheet.isOpen()) sheet.close(); });
  acts.closeSheet = () => sheet.close();
  acts.undo = () => { if (store.undo()) { toast('Undone'); render(true); } };
  acts.togglePriv = () => { A.privacy = !A.privacy; try { localStorage.setItem('ft2_privacy', A.privacy ? '1' : '0'); } catch (_) {} render(true); };
  acts.nav = el => FT2.go(el.dataset.to);
  acts.back = () => { if (history.length > 1) history.back(); else FT2.go('#/story'); };
  acts.toggleOpen = el => { const k = el.dataset.key; A.open[k] = !A.open[k]; render(true); };
  acts.monthPrev = () => { A.month = E.addMonths(A.month || FT2.curMonth(), -1); render(); };
  acts.monthNext = () => { const n = E.addMonths(A.month || FT2.curMonth(), 1); if (n <= E.addMonths(FT2.curMonth(), 1)) { A.month = n; render(); } };
  acts.monthNow = () => { A.month = FT2.curMonth(); render(); };

  /* chapter ribbon shown on every detail screen, so you always know where you are in the story */
  const CHAPTERS = [['transactions', 'Transactions', '#/activity'], ['spend', 'Spend status', '#/plan/budget'], ['loans', 'Loan status', '#/loans'], ['flow', 'Where it goes', '#/story/flow'], ['save', 'Where to save', '#/story/save'], ['heading', 'Heading', '#/plan/goals']];
  function ribbon() { return ''; }
  const field = (label, inner, hint) => '<label class="field"><span>' + esc(label) + '</span>' + inner + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</label>';
  const opts = (list, sel) => list.map(v => '<option value="' + esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(v) + '</option>').join('');

  Object.assign(FT2, { $, $$, esc, amt, amtS, icon, flowBar, barsChart, pairBars, meter, ring, chip, dot, toast, sheet, ribbon, field, opts, TIER_COLOR, tone, CHAPTERS, parseHref });
  try { A.privacy = localStorage.getItem('ft2_privacy') === '1'; } catch (_) {}
  
})(typeof self !== 'undefined' ? self : this);
