/* FinTrack Flow — Story home (hero + six chapters), "Where it goes" and "Where to save". */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A;
  const { esc, amt, icon, flowBar, barsChart, pairBars, meter, chip, dot, ribbon, TIER_COLOR, tone, toast } = FT2, acts = FT2.acts;
  const S = () => store.state;

  function welcome() {
    const live = store.liveAvailable(), ls = live ? store.liveSummary() : null;
    return '<div class="card" style="margin-top:8px"><div class="mid">Welcome to the sandbox</div><p class="sub" style="margin:6px 0 14px">This is a separate copy of FinTrack rebuilt as one connected story. It never writes to your live app. Start with sample data, copy your real data in read-only, or import a backup.</p>' +
      '<div class="list">' +
      '<button class="li" style="width:100%;text-align:left" data-act="loadDemo"><span class="grow"><span class="t">Try with sample data</span><br><span class="sub">6 months of realistic activity, 3 loans, budget, bills, goals.</span></span>' + icon('chevR') + '</button>' +
      (live ? '<button class="li" style="width:100%;text-align:left" data-act="importLive"><span class="grow"><span class="t">Copy my live FinTrack data</span><br><span class="sub">Found ' + ls.tx + ' entries, ' + ls.loans + ' loan records, ' + ls.accounts + ' accounts on this device. Read-only copy.</span></span>' + icon('chevR') + '</button>'
        : '<div class="li"><span class="grow"><span class="t">Copy my live FinTrack data</span><br><span class="sub">Not available here: it only works when this page is served from the same address as your live app (same browser storage).</span></span></div>') +
      '<label class="li" style="cursor:pointer"><span class="grow"><span class="t">Import a backup file</span><br><span class="sub">A FinTrack backup (.json) exported from the live app.</span></span>' + icon('chevR') + '<input type="file" accept=".json,application/json" data-change="importFile" hidden></label>' +
      '<button class="li" style="width:100%;text-align:left" data-act="startEmpty"><span class="grow"><span class="t">Start empty</span><br><span class="sub">Add an account, then your first entry.</span></span>' + icon('chevR') + '</button></div></div>';
  }
  FT2.welcome = welcome;

  function dueStrip(dues) {
    if (!dues.length) return '';
    return '<div class="due" aria-label="Due soon">' + dues.slice(0, 8).map(d => {
      const late = d.days < 0, when = d.days < 0 ? Math.abs(d.days) + 'd overdue' : d.days === 0 ? 'Today' : d.days === 1 ? 'Tomorrow' : 'in ' + d.days + ' days';
      return '<button class="' + (late ? 'late' : '') + '" data-act="' + (d.kind === 'emi' ? 'payEmi' : 'payRec') + '" data-key="' + esc(d.key || '') + '" data-id="' + esc(d.id || '') + '"><b class="amt">' + esc(E.short(d.amount)) + '</b><span style="font-size:12px">' + esc(d.name) + '</span><small>' + when + (d.auto ? ' · auto-pay' : '') + '</small></button>';
    }).join('') + '</div>';
  }

  function hero(h) {
    const sp = h.sp, P = h.picture, M = P.M;
    let big, sentence, cls = '';
    if (sp.none) { big = '—'; sentence = 'Record this month\'s income and I will tell you what is safe to spend each day.'; }
    else if (sp.state === 'over') { big = E.inr(0); cls = 'over'; sentence = 'You are ' + E.short(-sp.free) + ' short for the month once committed bills and EMIs are counted. Pause optional spending.'; }
    else if (sp.state === 'overToday') { big = E.inr(0); cls = 'watch'; sentence = 'You have already spent ' + E.short(sp.optToday) + ' on optional things today, ' + E.short(-sp.left) + ' above today\'s share.'; }
    else { big = E.inr(sp.left); cls = sp.state === 'tight' ? 'watch' : 'ok'; sentence = 'Today\'s share of ' + E.short(Math.max(0, sp.free)) + ' that is truly free after ' + E.short(sp.committed) + ' of EMIs, bills and essentials still to pay, over ' + sp.daysLeft + ' day' + (sp.daysLeft > 1 ? 's' : '') + '.'; }
    return '<section class="hero"><div class="lbl">Safe to spend today</div><div class="big amt ' + cls + '">' + esc(big) + '</div><p class="sentence">' + esc(sentence) + '</p>' +
      (sp.estimated ? '<p class="mute" style="margin-top:6px">Based on your usual income until this month\'s salary is recorded.</p>' : '') +
      (sp.cashShort ? '<p class="watch" style="font-size:13px;margin-top:8px">' + icon('alert', 15) + ' Cash in accounts (' + esc(E.short(sp.cash)) + ') is less than the ' + esc(E.short(sp.mustPay)) + ' of must-pay items.</p>' : '') +
      '<div class="tiles"><div class="tile"><span>Income</span><b class="amt">' + esc(E.short(M.income)) + '</b></div><div class="tile"><span>Spent</span><b class="amt">' + esc(E.short(M.expense)) + '</b></div><div class="tile"><span>Cash now</span><b class="amt">' + esc(E.short(h.liquid)) + '</b></div></div>' +
      dueStrip(h.dues) + '</section>';
  }

  function chapter(c) {
    const t = tone(c.tone);
    let extra = '';
    if (c.flow) { const P = FT2.cache.story.hero.picture; extra = '<div style="margin:12px 0 0">' + flowBar(P.segs, P.expected) + '</div>'; }
    if (c.id === 'save' && c.items && c.items.length) extra = '<div class="list" style="margin-top:8px">' + c.items.map(o => '<div class="li"><span class="grow"><span class="t" style="font-size:14px">' + esc(o.title) + '</span><br><span class="sub">' + esc(o.detail) + '</span></span></div>').join('') + '</div>';
    return '<article class="chap ' + t + '" id="ch-' + c.id + '"><span class="pin">' + c.n + '</span><div class="card"><div class="kick">' + esc(c.kicker) + '</div><h3>' + esc(c.title) + '</h3><p class="head">' + esc(c.headline) + '</p>' +
      '<div class="kpis">' + c.kpis.map(k => '<div class="kpi"><small>' + esc(k.label) + '</small><b class="amt ' + tone(k.tone) + '">' + esc(k.value) + '</b></div>').join('') + '</div>' + extra +
      (c.notes && c.notes.length ? '<div style="margin-top:8px">' + c.notes.map(n => '<div class="note">' + icon('info', 15) + '<span>' + esc(n) + '</span></div>').join('') + '</div>' : '') +
      (c.bridge ? '<div class="bridge">' + icon('chevD', 16) + '<span>' + esc(c.bridge) + '</span></div>' : '') +
      '<a class="cta" href="' + esc(c.cta.route) + '"><span>' + esc(c.cta.label) + '</span>' + icon('chevR', 16) + '</a></div></article>';
  }

  FT2.cache = {};
  FT2.views.story = function (r) {
    const sub = r.path[1];
    if (store.isEmpty()) return welcome();
    const st = FT2.cache.story = E.story(S(), FT2.today());
    if (sub === 'flow') return flowView(st);
    if (sub === 'save') return saveView(st);
    return (A.month && A.month !== FT2.curMonth() ? '<div class="banner">' + icon('info', 16) + '<span>The story is always about <b>this month</b>. Use Activity or Plan to look at ' + esc(E.monthLabel(A.month, true)) + '.</span></div>' : '') +
      hero(st.hero) + '<div class="sec"><h2>Your month, in order</h2><span class="mute">tap a chapter</span></div><div class="rail">' + st.chapters.map(chapter).join('') + '</div>';
  };

  /* ---------- chapter 4: where it goes ---------- */
  function flowView(st) {
    const P = st.hero.picture, M = P.M, c = st.chapters[3], pick = A.flowTier, total = Math.max(P.expected, 1);
    const hist = E.monthsHistory(S(), FT2.today(), 5).filter(m => m.txCount > 0).concat([M]);
    let h = ribbon('flow') + '<h1 class="mid" style="margin-bottom:4px">Where your money goes</h1><p class="sub" style="margin-bottom:14px">' + esc(c.headline) + '</p>';
    h += '<div class="card">' + flowBar(P.segs, P.expected, { tall: true, pick: true }) +
      '<div class="legend"><span>' + dot('loan') + ' Loans</span><span>' + dot('essential') + ' Essentials</span><span>' + dot('flexible') + ' Flexible</span><span>' + dot('avoidable') + ' Avoidable</span><span>' + dot('saving') + ' Savings</span><span><i class="tdot" style="--c:var(--c-left)"></i> Left</span></div><p class="mute" style="margin-top:8px">Solid = already paid. Striped = still to pay this month.</p></div>';
    h += '<div class="card"><div class="list">' + P.segs.map(s => {
      const open = pick === s.tier, cats = Object.values(M.byCat).filter(x => x.tier === s.tier).sort((a, b) => b.actual - a.actual), ups = P.ups.filter(u => u.kind !== 'income' && u.tier === s.tier), rem = P.remainderRows.filter(x => x.tier === s.tier);
      const adj = s.tier === 'flexible' || s.tier === 'avoidable';
      return '<div><button class="slice" data-act="pickTier" data-tier="' + s.tier + '">' + dot(s.tier) + '<span class="grow"><b>' + esc(s.label) + '</b><br><span class="sub">' + esc(E.TIER_HELP[s.tier]) + '</span></span><span style="text-align:right"><b class="amt">' + esc(E.short(s.total)) + '</b><br><span class="mute">' + (P.expected ? Math.round(s.total / P.expected * 100) : 0) + '% of income</span></span>' + icon(open ? 'chevD' : 'chevR', 16) + '</button>' +
        (open ? '<div style="padding:0 0 12px 19px">' +
          (s.spent ? '<div class="row sb sub" style="margin-bottom:4px"><span>Paid so far</span><span class="amt">' + esc(E.inr(s.spent)) + '</span></div>' : '') +
          cats.map(x => '<a class="row sb" style="padding:5px 0" href="#/activity?cat=' + encodeURIComponent(x.category) + '"><span>' + esc(x.category) + '</span><span class="amt">' + esc(E.inr(x.actual)) + '</span></a>').join('') +
          (s.upcoming ? '<div class="row sb sub" style="margin:8px 0 4px"><span>Still to pay</span><span class="amt">' + esc(E.inr(s.upcoming)) + '</span></div>' : '') +
          ups.map(u => '<div class="row sb mute" style="padding:3px 0"><span>' + esc(u.name) + ' · ' + esc(E.dateLabel(u.date)) + '</span><span class="amt">' + esc(E.inr(u.amount)) + '</span></div>').join('') +
          rem.map(u => '<div class="row sb mute" style="padding:3px 0"><span>' + esc(u.category) + ' · budget not yet spent</span><span class="amt">' + esc(E.inr(u.amount)) + '</span></div>').join('') +
          (adj ? '<p class="watch" style="font-size:13px;margin-top:8px">This is the slice you can actually change.</p>' : '') + '</div>' : '') + '</div>';
    }).join('') +
      '<div class="slice"><i class="tdot" style="--c:var(--c-left)"></i><span class="grow"><b>Left over</b><br><span class="sub">Income minus everything above</span></span><b class="amt ' + (P.left >= 0 ? 'ok' : 'over') + '">' + esc(E.short(P.left)) + '</b></div></div></div>';
    // daily rhythm
    const dom = M.dom, dailyMax = Math.max(...M.daily, 1);
    h += '<div class="sec"><h2>Day by day</h2><span class="mute">avg ' + esc(E.short(M.avgPerDay)) + '/day · ' + M.noSpendDays + ' no-spend days</span></div><div class="card">' + barsChart(M.daily, { today: dom - 1, future: dom - 1, h: 96, labels: [[0, '1'], [Math.floor(M.dim / 2), String(Math.floor(M.dim / 2) + 1)], [M.dim - 1, String(M.dim)]], label: 'Daily spending' }) + '</div>';
    h += '<div class="sec"><h2>Income vs spent</h2></div><div class="card">' + pairBars(hist.map(m => ({ label: E.monthLabel(m.mk), a: m.income, b: m.expense }))) + '<div class="legend"><span><i class="tdot" style="--c:var(--mint)"></i> Income</span><span><i class="tdot" style="--c:var(--coral)"></i> Spent</span></div></div>';
    h += '<a class="btn pri block" href="#/story/save">Next: where you can save ' + icon('chevR', 16) + '</a>';
    return h;
  }
  acts.pickTier = el => { A.flowTier = A.flowTier === el.dataset.tier ? '' : el.dataset.tier; FT2.render(true); };

  /* ---------- chapter 5: where to save ---------- */
  function wiHtml() {
    const w = A.whatIf, r = E.whatIf(S(), FT2.today(), { cutAvoidable: w.avoid, cutFlexible: w.flex, extra: w.extra });
    let out = '<div class="kpis"><div class="kpi"><small>Freed per month</small><b class="amt ok">' + esc(E.short(r.freed)) + '</b></div><div class="kpi"><small>Per year</small><b class="amt ok">' + esc(E.short(r.annual)) + '</b></div><div class="kpi"><small>Avoidable avg</small><b class="amt">' + esc(E.short(r.avoidAvg)) + '</b></div></div>';
    if (r.hasLoans) out += '<p style="margin-top:12px">' + (r.freed > 0 ? 'Put that against your loans (highest rate first) and you are debt-free <b>' + (r.monthsSaved > 0 ? r.monthsSaved + ' month' + (r.monthsSaved > 1 ? 's' : '') + ' sooner' : 'about the same time') + '</b>' + (r.altFree ? ', by <b>' + esc(E.monthLabel(r.altFree, true)) + '</b>' : '') + (r.interestSaved > 0 ? ', and save about <b class="ok amt">' + esc(E.short(r.interestSaved)) + '</b> interest.' : '.') : 'Move a slider to see how freeing cash changes your debt-free date.') + '</p>' + (r.baseFree ? '<p class="mute" style="margin-top:4px">Today\'s path: debt-free ' + esc(E.monthLabel(r.baseFree, true)) + '.</p>' : '');
    else out += '<p style="margin-top:12px">No loans to repay, so ' + esc(E.short(r.annual)) + ' a year could go straight into goals and your safety net.</p>';
    return out;
  }
  function saveView(st) {
    const o = st.hero.opportunities, c = st.chapters[4], w = A.whatIf;
    let h = ribbon('save') + '<h1 class="mid" style="margin-bottom:4px">Where you can save</h1><p class="sub" style="margin-bottom:14px">' + esc(c.headline) + '</p>';
    h += '<div class="card"><h3>Ranked by what it is worth</h3>' + (o.items.length ? '<div class="list">' + o.items.map(i => '<div class="li" style="align-items:flex-start">' + dot(i.tier) + '<span class="grow"><span class="t">' + esc(i.title) + '</span><br><span class="sub">' + esc(i.detail) + '</span>' + (i.note ? '<br><span class="mute">' + esc(i.note) + '</span>' : '') + '<br><a class="chip ' + tone(i.tone) + '" style="margin-top:6px" href="' + esc(i.action.route) + '">' + esc(i.action.label) + '</a></span><span class="r">' + (i.oneOff ? '<b class="amt ok">' + esc(E.short(i.oneOff)) + '</b><br><span class="mute">once</span>' : i.monthly ? '<b class="amt ' + tone(i.tone) + '">' + esc(E.short(i.monthly)) + '</b><br><span class="mute">/ month</span>' : '')+ '</span></div>').join('') + '</div>' : '<div class="empty"><div class="mid">Nothing stands out</div>Spending is in line with your plan and your own history.</div>') + '</div>';
    h += '<div class="sec"><h2>What if I cut back?</h2></div><div class="card"><div class="field"><span>Cut avoidable spending by <b id="wiA">' + w.avoid + '%</b></span><input type="range" min="0" max="100" step="5" value="' + w.avoid + '" data-input="wi" data-k="avoid"></div>' +
      '<div class="field"><span>Cut flexible spending by <b id="wiF">' + w.flex + '%</b></span><input type="range" min="0" max="50" step="5" value="' + w.flex + '" data-input="wi" data-k="flex"></div>' +
      '<label class="field"><span>Plus an extra amount per month</span><input inputmode="decimal" value="' + (w.extra || '') + '" placeholder="0" data-input="wi" data-k="extra"></label><div id="wiBox">' + wiHtml() + '</div></div>';
    h += '<a class="btn pri block" href="#/plan/goals">Next: where you are heading ' + icon('chevR', 16) + '</a>';
    return h;
  }
  acts.wi = el => { const k = el.dataset.k; A.whatIf[k] = E.num(el.value); const a = FT2.$('#wiA'), f = FT2.$('#wiF'); if (a) a.textContent = A.whatIf.avoid + '%'; if (f) f.textContent = A.whatIf.flex + '%'; const b = FT2.$('#wiBox'); if (b) b.innerHTML = wiHtml(); };

  /* ---------- onboarding actions ---------- */
  acts.loadDemo = () => { store.loadDemo(root.FTE_DEMO, FT2.today()); toast('Sample data loaded'); FT2.go('#/story'); FT2.render(); };
  acts.importLive = () => { const s = store.importLive(); toast('Copied ' + s.tx + ' entries, ' + s.loans + ' loan records (read-only)'); FT2.go('#/story'); FT2.render(); };
  acts.startEmpty = () => { store.commit(s => { if (!s.accounts.length) s.accounts.push({ name: 'Cash', initialBalance: 0 }); }, 'start'); toast('Added a Cash account — add your first entry'); FT2.render(); };
  acts.importFile = el => {
    const f = el.files && el.files[0]; if (!f) return; const rd = new FileReader();
    rd.onload = () => { try { store.importBackup(String(rd.result)); toast('Backup imported'); FT2.go('#/story'); FT2.render(); } catch (e) { toast(e.message, { error: true }); } };
    rd.readAsText(f);
  };
})(typeof self !== 'undefined' ? self : this);
