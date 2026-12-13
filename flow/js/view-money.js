/* Flow 2 — Money tab: Accounts, Where it goes (flow), Where to save (leaks + what-if). */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, amt, icon, flowBar, barsChart, pairBars, meter, chip, dot, ribbon, TIER_COLOR, tone, toast, field, opts, sheet } = FT2;
  const S = () => store.state;
  const seg = cur => '<div class="tabs">' + [['accounts', 'Accounts'], ['flow', 'Where it goes'], ['save', 'Where to save']].map(([k, l]) => '<a class="' + (cur === k ? 'on' : '') + '" href="#/money/' + k + '">' + l + '</a>').join('') + '</div>';
  FT2.views.money = function (r) {
    if (store.isEmpty()) return FT2.welcome();
    const sub = r.path[1] || 'accounts', st = FT2.cache.story = E.story(S(), FT2.today());
    return seg(sub) + (sub === 'flow' ? flowView(st) : sub === 'save' ? saveView(st) : accounts(st));
  };
  function accounts() {
    const st = S(), bal = E.balances(st), tot = E.liquid(st), mx = Math.max(...Object.values(bal).map(Math.abs), 1), meta = store.meta();
    let h = '<div class="hello"><div><small>Everything you hold</small><h1>Accounts</h1></div></div><div class="card"><div class="sub">Total across accounts</div><div class="big amt">' + esc(E.inr(tot)) + '</div></div>';
    h += '<div class="card" style="padding:4px 16px">' + (st.accounts.length ? '<div class="list">' + st.accounts.map(a => '<div class="acc"><span class="ai">' + icon('bank', 20) + '</span><button class="grow" style="text-align:left" data-act="editAcc" data-name="' + esc(a.name) + '"><span class="t">' + esc(a.name) + '</span><div style="margin-top:6px">' + meter(Math.abs(bal[a.name]) / mx * 100, { color: bal[a.name] < 0 ? 'var(--coral)' : 'var(--vio2)' }) + '</div></button><a href="#/spend/entries?account=' + encodeURIComponent(a.name) + '" style="text-align:right"><b class="amt ' + (bal[a.name] < 0 ? 'over' : '') + '">' + esc(E.inr(bal[a.name])) + '</b><br><span class="mute">entries</span></a></div>').join('') + '</div>' : '<div class="empty">No accounts yet.</div>') + '</div>';
    h += '<div class="row" style="gap:8px"><button class="btn grow" data-act="editAcc" data-name="">' + icon('plus', 16) + ' Account</button><button class="btn grow" data-act="addTx" data-type="Transfer">' + icon('swap', 16) + ' Transfer</button></div>';
    return h;
  }
  /* ---------- chapter 4: where it goes ---------- */
  function flowView(st) {
    const P = st.hero.picture, M = P.M, c = st.chapters[3], pick = A.flowTier, total = Math.max(P.expected, 1);
    const hist = E.monthsHistory(S(), FT2.today(), 5).filter(m => m.txCount > 0).concat([M]);
    let h = '<div class="hello"><div><small>Chapter 4 · Where it goes</small><h1>Where your money goes</h1></div></div><p class="sub" style="margin-bottom:14px">' + esc(c.headline) + '</p>';
    h += '<div class="card">' + FT2.sankey(P) + '</div>';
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
    let h = '<div class="hello"><div><small>Chapter 5 · What to change</small><h1>Where you can save</h1></div></div><p class="sub" style="margin-bottom:14px">' + esc(c.headline) + '</p>';
    h += '<div class="card"><h3>Ranked by what it is worth</h3>' + (o.items.length ? '<div class="list">' + o.items.map(i => '<div class="li" style="align-items:flex-start">' + dot(i.tier) + '<span class="grow"><span class="t">' + esc(i.title) + '</span><br><span class="sub">' + esc(i.detail) + '</span>' + (i.note ? '<br><span class="mute">' + esc(i.note) + '</span>' : '') + '<br><a class="chip ' + tone(i.tone) + '" style="margin-top:6px" href="' + esc(i.action.route) + '">' + esc(i.action.label) + '</a></span><span class="r">' + (i.oneOff ? '<b class="amt ok">' + esc(E.short(i.oneOff)) + '</b><br><span class="mute">once</span>' : i.monthly ? '<b class="amt ' + tone(i.tone) + '">' + esc(E.short(i.monthly)) + '</b><br><span class="mute">/ month</span>' : '')+ '</span></div>').join('') + '</div>' : '<div class="empty"><div class="mid">Nothing stands out</div>Spending is in line with your plan and your own history.</div>') + '</div>';
    h += '<div class="sec"><h2>What if I cut back?</h2></div><div class="card"><div class="field"><span>Cut avoidable spending by <b id="wiA">' + w.avoid + '%</b></span><input type="range" min="0" max="100" step="5" value="' + w.avoid + '" data-input="wi" data-k="avoid"></div>' +
      '<div class="field"><span>Cut flexible spending by <b id="wiF">' + w.flex + '%</b></span><input type="range" min="0" max="50" step="5" value="' + w.flex + '" data-input="wi" data-k="flex"></div>' +
      '<label class="field"><span>Plus an extra amount per month</span><input inputmode="decimal" value="' + (w.extra || '') + '" placeholder="0" data-input="wi" data-k="extra"></label><div id="wiBox">' + wiHtml() + '</div></div>';
    return h;
  }
  acts.wi = el => { const k = el.dataset.k; A.whatIf[k] = E.num(el.value); const a = FT2.$('#wiA'), f = FT2.$('#wiF'); if (a) a.textContent = A.whatIf.avoid + '%'; if (f) f.textContent = A.whatIf.flex + '%'; const b = FT2.$('#wiBox'); if (b) b.innerHTML = wiHtml(); };

})(typeof self !== 'undefined' ? self : this);
