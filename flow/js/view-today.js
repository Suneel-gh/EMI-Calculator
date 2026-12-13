/* Flow 2 — Today: dial, play-my-month, money-flow diagram, next move, chapter chips, story player, footers. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, flowBar, barsChart, meter, ring, chip, dot, TIER_COLOR, tone, toast } = FT2;
  const S = () => store.state;
  Object.assign(FT2.IC, { play: '<path d="M7 4.5v15l12-7.5z"/>', pause: '<path d="M8 5v14M16 5v14"/>', home: '<path d="M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10"/>', wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm0 0V6a2 2 0 0 1 2-2h12M16 14h2"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>', list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', pie: '<path d="M12 3v9h9A9 9 0 0 0 12 3zM10 5a8 8 0 1 0 9 9"/>', scale: '<path d="M12 4v16M5 20h14M6 7h12M6 7l-3 7a3 3 0 0 0 6 0L6 7zm12 0l-3 7a3 3 0 0 0 6 0l-3-7z"/>' });
  const ROUTE = { transactions: '#/spend/entries', spend: '#/spend/status', loans: '#/loans', flow: '#/story/flow', save: '#/story/save', heading: '#/plan/goals' };
  const CTA = { transactions: 'Open entries', spend: 'See spend status', loans: 'Open loans', flow: 'Explore the flow', save: 'See what to change', heading: 'Open goals' };

  function dial(sp) {
    const R = 54, C = 2 * Math.PI * R; let pctUsed = 0, col = 'var(--mint)', big, sub;
    if (sp.none) { big = '—'; sub = 'no income yet'; col = 'var(--mute)'; }
    else { pctUsed = sp.allowance > 0 ? Math.min(1, sp.optToday / sp.allowance) : (sp.state === 'over' ? 1 : 0); big = E.short(Math.max(0, sp.left)); sub = 'safe today'; col = sp.state === 'ok' ? 'var(--mint)' : sp.state === 'tight' ? 'var(--amber)' : 'var(--coral)'; }
    return '<div class="dial"><svg viewBox="0 0 132 132" aria-hidden="true"><circle cx="66" cy="66" r="' + R + '" fill="none" stroke="var(--line)" stroke-width="11"/><circle cx="66" cy="66" r="' + R + '" fill="none" stroke="' + col + '" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + (C * (1 - pctUsed)).toFixed(1) + ' ' + C.toFixed(1) + '"/></svg><div class="c"><b class="amt" style="color:' + col + '">' + esc(big) + '</b><span>' + sub + '</span></div></div>';
  }
  function sayText(sp) {
    if (sp.none) return 'Record this month\'s income and I will work out what is safe to spend each day.';
    if (sp.state === 'over') return 'You are <b>' + esc(E.short(-sp.free)) + ' short</b> for the month once bills and EMIs are counted. Pause optional spending.';
    if (sp.state === 'overToday') return 'You have spent <b>' + esc(E.short(sp.optToday)) + '</b> on optional things today, above today\'s share. Tomorrow resets.';
    return 'Today\'s share of <b>' + esc(E.short(Math.max(0, sp.free))) + '</b> that is truly free, after ' + esc(E.short(sp.committed)) + ' of EMIs and bills still to pay, spread over ' + sp.daysLeft + ' day' + (sp.daysLeft > 1 ? 's' : '') + '.';
  }

  function sankey(P) {
    const W = 340, H = 236, gap = 9, x0 = 14, x1 = 176, nw = 11, segs = P.segs.filter(s => s.total > 0.5);
    const left = P.expected - P.allocated, nodes = segs.map(s => ({ tier: s.tier, label: s.label, v: s.total, spent: s.spent, due: s.upcoming, color: TIER_COLOR[s.tier] }));
    if (left > 0.5) nodes.push({ tier: 'left', label: 'Left over', v: left, color: 'var(--c-left)', spent: 0, due: 0 });
    const total = Math.max(P.expected, P.allocated, 1), n = nodes.length; if (!n) return '<div class="empty">Add income and spending to see the flow.</div>';
    const sc = (H - gap * (n - 1)) / total, sl = H / total; let ly = 0, ry = 0, out = '';
    const lab = []; { let yy = 0; nodes.forEach(nd => { const hr = nd.v * sc; lab.push(yy + hr / 2); yy += hr + gap; }); for (let i = 1; i < lab.length; i++) lab[i] = Math.max(lab[i], lab[i - 1] + 27); const over = lab[lab.length - 1] - (H - 6); if (over > 0) for (let i = lab.length - 1; i >= 0; i--) { lab[i] -= over; if (i && lab[i - 1] > lab[i] - 27) lab[i - 1] = lab[i] - 27; } }
    nodes.forEach((nd, ni) => {
      const hl = nd.v * sl, hr = nd.v * sc, xm = (x0 + nw + x1) / 2;
      out += '<path d="M' + (x0 + nw) + ' ' + ly.toFixed(1) + ' C' + xm + ' ' + ly.toFixed(1) + ' ' + xm + ' ' + ry.toFixed(1) + ' ' + x1 + ' ' + ry.toFixed(1) + ' L' + x1 + ' ' + (ry + hr).toFixed(1) + ' C' + xm + ' ' + (ry + hr).toFixed(1) + ' ' + xm + ' ' + (ly + hl).toFixed(1) + ' ' + (x0 + nw) + ' ' + (ly + hl).toFixed(1) + ' Z" style="fill:' + nd.color + ';opacity:.5"/>';
      const pc = P.expected ? Math.round(nd.v / P.expected * 100) : 0, mid = lab[ni], real = ry + hr / 2;
      if (Math.abs(mid - real) > 2) out += '<path d="M' + (x1 + nw) + ' ' + real.toFixed(1) + ' L' + (x1 + nw + 5) + ' ' + mid.toFixed(1) + '" style="stroke:' + nd.color + ';fill:none;opacity:.8"/>';
      out += '<g class="nd" data-act="flowTo" data-tier="' + nd.tier + '" role="button" tabindex="0"><rect x="' + x1 + '" y="' + ry.toFixed(1) + '" width="' + nw + '" height="' + Math.max(hr, 3).toFixed(1) + '" rx="3" style="fill:' + nd.color + '"/><text class="tl" x="' + (x1 + nw + 8) + '" y="' + (mid - 3).toFixed(1) + '">' + esc(nd.label) + '</text><text class="ts" x="' + (x1 + nw + 8) + '" y="' + (mid + 11).toFixed(1) + '">' + esc(E.short(nd.v)) + ' · ' + pc + '%</text></g>';
      ly += hl; ry += hr + gap;
    });
    out += '<rect x="' + x0 + '" y="0" width="' + nw + '" height="' + H + '" rx="3" style="fill:var(--vio2)"/><text class="tl" x="' + x0 + '" y="' + (H + 16) + '">Income</text><text class="ts" x="' + (x0 + 46) + '" y="' + (H + 16) + '">' + esc(E.short(P.expected)) + (P.estimated ? ' (usual)' : '') + '</text>';
    return '<svg class="sankey" viewBox="0 0 ' + W + ' ' + (H + 24) + '" role="img" aria-label="How income splits across loans, essentials, flexible, avoidable, savings and what is left">' + out + '</svg>';
  }
  FT2.sankey = sankey;
  acts.flowTo = el => { A.flowTier = el.dataset.tier === 'left' ? '' : el.dataset.tier; FT2.go('#/story/flow'); };

  function dueStrip(dues) {
    if (!dues.length) return '';
    return '<div class="due">' + dues.slice(0, 8).map(d => { const late = d.days < 0, when = late ? Math.abs(d.days) + 'd overdue' : d.days === 0 ? 'Today' : d.days === 1 ? 'Tomorrow' : 'in ' + d.days + ' days';
      return '<button class="' + (late ? 'late' : '') + '" data-act="' + (d.kind === 'emi' ? 'payEmi' : 'payRec') + '" data-key="' + esc(d.key || '') + '" data-id="' + esc(d.id || '') + '"><b class="amt">' + esc(E.short(d.amount)) + '</b><span style="font-size:12px">' + esc(d.name) + '</span><small>' + when + (d.auto ? ' · auto-pay' : '') + '</small></button>'; }).join('') + '</div>';
  }

  FT2.welcome = function () {
    const live = store.liveAvailable(), ls = live ? store.liveSummary() : null;
    const row = (act, t, d, extra) => '<button class="li" style="width:100%;text-align:left" data-act="' + act + '"><span class="grow"><span class="t">' + t + '</span><br><span class="sub">' + d + '</span></span>' + icon('chevR') + '</button>';
    return '<div class="hello"><div><small>Flow · test version</small><h1>Let\'s set up your money story</h1></div></div><div class="card"><p class="sub" style="margin-bottom:12px">This is a separate copy of FinTrack. It never changes your live app. Pick how to start:</p><div class="list">' +
      row('loadDemo', 'Try with sample data', '6 months of activity, 3 loans, budget, bills and goals.') +
      '<label class="li" style="cursor:pointer"><span class="grow"><span class="t">Import my FinTrack backup</span><br><span class="sub">Live app → Profile → backup/export, then choose the .json file here.</span></span>' + icon('chevR') + '<input type="file" accept=".json,application/json" data-change="importFile" hidden></label>' +
      (live ? row('importLive', 'Copy my live FinTrack data', 'Found ' + ls.tx + ' entries on this device. Read-only copy.') : '') +
      row('startEmpty', 'Start empty', 'Add a Cash account and your first entry.') + '</div></div>';
  };

  FT2.views.today = function () {
    if (store.isEmpty()) return FT2.welcome();
    const st = FT2.cache.story = E.story(S(), FT2.today()), h = st.hero, sp = h.sp, P = h.picture, M = P.M, top = h.opportunities.items.find(o => !o.warning), now = new Date(), hr = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: S().settings.tz }).format(now));
    const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    let o = '<div class="hello"><div><small>' + esc(new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: S().settings.tz }).format(now)) + '</small><h1>' + greet + '</h1></div></div>';
    o += '<section class="hero2"><div class="lbl">Safe to spend today</div><div class="dialrow">' + dial(sp) + '<p class="say">' + sayText(sp) + '</p></div>' +
      (sp.cashShort ? '<p class="watch" style="font-size:13px;margin-top:10px">' + icon('alert', 15) + ' Cash in accounts (' + esc(E.short(sp.cash)) + ') is below ' + esc(E.short(sp.mustPay)) + ' of must-pay items.</p>' : '') +
      '<div class="stat3"><button data-act="nav" data-to="#/spend/entries"><span>Spent</span><b class="amt">' + esc(E.short(M.expense)) + '</b></button><button data-act="nav" data-to="#/story/flow"><span>Committed</span><b class="amt">' + esc(E.short(sp.committed)) + '</b></button><button data-act="nav" data-to="#/money"><span>Cash now</span><b class="amt">' + esc(E.short(h.liquid)) + '</b></button></div>' + dueStrip(h.dues) + '</section>';
    o += '<button class="playbtn" data-act="playStory"><span class="pi">' + icon('play', 20) + '</span><span><b>Play my month</b><small>6 chapters · about a minute · every number links through</small></span></button>';
    o += '<div class="card"><div class="row sb" style="margin-bottom:8px"><h3 style="margin:0">Where this month\'s income goes</h3><a class="mute" href="#/story/flow" style="font-weight:700;color:var(--vio2)">Details</a></div>' + sankey(P) + '<p class="mute" style="margin-top:6px">Tap a bar to see what is inside it.</p></div>';
    if (top) o += '<div class="card"><div class="move"><span class="mi">' + icon('bulb', 20) + '</span><div class="grow"><div class="mute" style="font-weight:700;letter-spacing:.06em;text-transform:uppercase;font-size:11px">Your next best move</div><div class="t" style="font-weight:700;margin:2px 0">' + esc(top.title) + '</div><div class="sub">' + esc(top.detail) + '</div><a class="chip ' + tone(top.tone) + '" style="margin-top:8px" href="' + esc(top.action.route) + '">' + esc(top.action.label) + '</a></div></div></div>';
    o += '<div class="sec"><h2>Your month in six steps</h2></div><div class="chips2">' + st.chapters.map(c => '<button class="chp ' + tone(c.tone) + '" data-act="nav" data-to="' + ROUTE[c.id] + '"><i>' + c.n + '</i><b>' + esc(c.title) + '</b><small>' + esc(c.kpis[0].label) + ': ' + esc(c.kpis[0].value) + '</small></button>').join('') + '</div>';
    return o;
  };

  /* ---------- footer: every tab hands over to the next chapter ---------- */
  const NEXT = {
    'spend/entries': [0, '#/spend/status', 'Spend status'], 'spend/status': [1, '#/plan/budget', 'Plan'], 'plan/budget': [1, '#/loans', 'Loans'], 'plan/recurring': [1, '#/loans', 'Loans'], 'plan/goals': [5, '#today', 'Back to Today'],
    'loans': [2, '#/story/flow', 'Where it goes'], 'money/flow': [3, '#/story/save', 'Where to save'], 'money/save': [4, '#/plan/goals', 'Goals'], 'money/accounts': [3, '#/story/flow', 'Where it goes'],
  };
  FT2.footer = function (r) {
    if (store.isEmpty()) return '';
    const key = r.path[0] === 'loans' ? 'loans' : r.path[0] === 'plan' ? 'plan/' + (r.path[1] || A.planTab || 'budget') : r.path[0] === 'money' ? 'money/' + (r.path[1] || 'accounts') : r.path.slice(0, 2).join('/'), n = NEXT[key]; if (!n) return '';
    const ch = (FT2.cache.story = E.story(S(), FT2.today())).chapters[n[0]];
    return '<a class="foot" href="' + n[1] + '"><span class="grow"><small>Next in your story</small><b>' + esc(n[2]) + '</b><br><span class="sub">' + esc(ch.bridge || ch.headline) + '</span></span>' + icon('chevR') + '</a>';
  };

  /* ---------- story player ---------- */
  let slides = [], idx = 0, timer = 0, t0 = 0, paused = false, DUR = 8000;
  function slideHtml(s) {
    const c = s.c;
    if (s.end) return '<div class="slide in"><div class="k">The one thing to do</div><h2>' + esc(s.title) + '</h2><p class="br">' + esc(s.detail) + '</p><button class="btn pri go" data-act="playGo" data-to="' + esc(s.route) + '">' + esc(s.cta) + '</button></div>';
    let vis = '';
    const sp = FT2.cache.story.hero;
    if (c.id === 'transactions') vis = barsChart(sp.picture.M.daily, { today: sp.picture.M.dom - 1, future: sp.picture.M.dom - 1, h: 90, label: 'Daily spend' });
    else if (c.id === 'spend') { const M = sp.picture.M, pl = M.plannedTotal || M.requiredTotal, used = pl ? (M.expense - M.tiers.saving) / pl * 100 : 0; vis = meter(used, { marker: M.dom / M.dim * 100, tone: used > 100 ? 'over' : '' }); }
    else if (c.id === 'loans') { const L = E.loanStates(S(), FT2.today()).filter(l => l.active), mx = Math.max(...L.map(l => l.monthsLeft || 0), 1); vis = '<div class="ladder">' + L.map(l => '<div class="lr"><b>' + esc(l.name) + '</b><div class="lbar"><i style="width:' + Math.max(4, (l.monthsLeft || 0) / mx * 100) + '%"></i></div><span>' + (l.monthsLeft != null ? l.monthsLeft + ' mo' : '—') + '</span></div>').join('') + '</div>'; }
    else if (c.id === 'flow') vis = sankey(sp.picture);
    else if (c.id === 'save') vis = '<div class="list">' + (c.items || []).map(o => '<div class="li"><span class="grow"><span class="t">' + esc(o.title) + '</span></span><b class="amt ok">' + esc(E.short(o.monthly || o.oneOff || 0)) + '</b></div>').join('') + '</div>';
    else if (c.id === 'heading') { const e = E.emergency(S(), FT2.today(), 6); vis = '<div class="row" style="gap:14px"><div style="width:64px">' + ring(e.need ? Math.min(100, e.liquid / e.need * 100) : 0) + '</div><span class="sub">Safety net toward ' + 6 + ' months of must-pay costs</span></div>'; }
    return '<div class="slide in"><div class="k">Chapter ' + c.n + ' of 6 · ' + esc(c.kicker) + '</div><h2>' + esc(c.headline) + '</h2><div class="big3">' + c.kpis.map(k => '<div><small>' + esc(k.label) + '</small><b class="amt ' + 'tone-' + tone(k.tone) + '">' + esc(k.value) + '</b></div>').join('') + '</div><div class="vis">' + vis + '</div>' + (c.bridge ? '<p class="br">' + esc(c.bridge) + '</p>' : '') + '<button class="btn go" data-act="playGo" data-to="' + ROUTE[c.id] + '">' + esc(CTA[c.id]) + ' ' + icon('chevR', 16) + '</button></div>';
  }
  function showSlide() {
    const p = FT2.$('#player'); if (!p) return;
    p.querySelector('.pg').innerHTML = slides.map((_, i) => '<i class="' + (i < idx ? 'done' : '') + '"><b></b></i>').join('');
    p.querySelector('.body').innerHTML = slideHtml(slides[idx]); t0 = performance.now(); tick();
  }
  function tick() {
    cancelAnimationFrame(timer); const p = FT2.$('#player'); if (!p || !p.classList.contains('open')) return;
    const bar = p.querySelectorAll('.pg i b')[idx], reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const loop = now => { if (!p.classList.contains('open')) return; if (paused) { t0 = now - (bar ? Number(bar.dataset.p || 0) * DUR : 0); } const f = Math.min(1, (now - t0) / DUR); if (bar) { bar.style.transform = 'scaleX(' + f + ')'; bar.dataset.p = f; } if (f >= 1 && !reduce) { if (idx < slides.length - 1) { idx++; showSlide(); } return; } if (reduce && bar) bar.style.transform = 'scaleX(1)'; timer = requestAnimationFrame(loop); };
    timer = requestAnimationFrame(loop);
  }
  acts.playStory = () => {
    const st = FT2.cache.story = E.story(S(), FT2.today()), top = st.hero.opportunities.items.find(o => !o.warning);
    slides = st.chapters.map(c => ({ c })); slides.push(top ? { end: true, title: top.title, detail: top.detail + ' Small, specific, and it changes every chapter you just saw.', cta: top.action.label, route: top.action.route } : { end: true, title: 'You are on track.', detail: 'Nothing needs fixing right now. Check back tomorrow, your safe-to-spend resets.', cta: 'Back to Today', route: '#today' });
    idx = 0; paused = false; const p = FT2.$('#player'); p.classList.add('open'); document.body.classList.add('noscroll'); showSlide();
  };
  function closePlayer() { cancelAnimationFrame(timer); const p = FT2.$('#player'); if (p) p.classList.remove('open'); document.body.classList.remove('noscroll'); }
  acts.playClose = closePlayer;
  acts.playNext = () => { if (idx < slides.length - 1) { idx++; showSlide(); } else closePlayer(); };
  acts.playPrev = () => { if (idx > 0) { idx--; showSlide(); } else showSlide(); };
  acts.playPause = el => { paused = !paused; el.innerHTML = icon(paused ? 'play' : 'pause', 18); };
  acts.playGo = el => { closePlayer(); FT2.go(el.dataset.to); };
  document.addEventListener('keydown', e => { const p = FT2.$('#player'); if (!p || !p.classList.contains('open')) return; if (e.key === 'ArrowRight') acts.playNext(); else if (e.key === 'ArrowLeft') acts.playPrev(); else if (e.key === 'Escape') closePlayer(); });

  /* ---------- onboarding actions ---------- */
  acts.loadDemo = () => { store.loadDemo(root.FTE_DEMO, FT2.today()); toast('Sample data loaded'); FT2.go('#today'); };
  acts.importLive = () => { const s = store.importLive(); toast('Copied ' + s.tx + ' entries (read-only)'); FT2.go('#today'); };
  acts.startEmpty = () => { store.commit(s => { if (!s.accounts.length) s.accounts.push({ name: 'Cash', initialBalance: 0 }); }, 'start'); toast('Cash account added. Tap + for your first entry.'); FT2.render(); };
  acts.importFile = el => { const f = el.files && el.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { try { store.importBackup(String(rd.result)); toast('Backup imported'); FT2.go('#today'); } catch (e) { toast(e.message, { error: true }); } }; rd.readAsText(f); };
  acts.addMenu = () => FT2.openTx();
})(typeof self !== 'undefined' ? self : this);
