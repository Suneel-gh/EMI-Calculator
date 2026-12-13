/* Flow 2 — Spend tab: Entries (heat calendar + list) and Status (plan vs actual by tier). */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, dot, chip, flowBar, meter } = FT2;
  const S = () => store.state;
  let limit = 80;
  const seg = cur => '<div class="tabs"><a class="' + (cur === 'entries' ? 'on' : '') + '" href="#/spend/entries">Entries</a><a class="' + (cur === 'status' ? 'on' : '') + '" href="#/spend/status">Status</a></div>';

  FT2.views.spend = function (r) {
    if (store.isEmpty()) return FT2.welcome();
    return (r.path[1] === 'status' ? status(r) : entries(r));
  };

  function heat(M, today, sel) {
    const mx = Math.max(...M.daily, 1), first = new Date(M.mk + '-01T12:00:00Z').getUTCDay(), off = (first + 6) % 7; // Monday first
    let h = '<div class="heat">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => '<span class="dw">' + d + '</span>').join('') + '<i></i>'.repeat(off);
    M.daily.forEach((v, i) => {
      const d = E.dateIn(M.mk, i + 1), fut = d > today, pc = v ? 18 + Math.round(v / mx * 62) : 0;
      h += '<button class="' + [fut ? 'fut' : '', d === today ? 'td' : '', d === sel ? 'sel' : ''].join(' ') + '" style="--h:' + (v ? 'color-mix(in srgb,var(--vio) ' + pc + '%,var(--card2))' : 'var(--card2)') + '" data-act="nav" data-to="#/spend/entries?date=' + d + '" aria-label="' + esc(E.dateLabel(d)) + ': ' + esc(E.inr(v)) + '">' + (i + 1) + '</button>';
    });
    return h + '</div><p class="mute" style="margin-top:8px">Darker day = more spent. Tap a day to see it.</p>';
  }

  function entries(r) {
    const st = S(), mk = A.month || FT2.curMonth(), today = FT2.today(), q = (r.q.q || '').trim(), cat = r.q.cat || '', typeF = r.q.type || 'all', accF = r.q.account || '', date = r.q.date || '';
    const M = E.monthModel(st, mk, today), global = !!q;
    let list = (global ? st.tx : M.txs).slice();
    if (date) list = list.filter(t => t.date === date);
    if (cat) list = list.filter(t => E.norm(t.category) === E.norm(cat));
    if (typeF !== 'all') list = list.filter(t => E.txType(t) === typeF);
    if (accF) list = list.filter(t => t.account === accF || t.toAccount === accF);
    if (q) { const n = q.toLowerCase(); list = list.filter(t => (t.note + ' ' + t.category + ' ' + t.subcategory + ' ' + t.account).toLowerCase().includes(n)); }
    list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
    const shown = list.slice(0, limit);
    const link = patch => { const o = { q, cat, type: typeF === 'all' ? '' : typeF, account: accF, date, ...patch }; const s = Object.entries(o).filter(([, v]) => v).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'); return '#/spend/entries' + (s ? '?' + s : ''); };
    const tin = E.sum(list.filter(t => E.txType(t) === 'income'), t => t.amount), tout = E.sum(list.filter(t => E.txType(t) === 'expense'), t => t.amount);
    let h = seg('entries') + '<div class="hello"><div><small>Chapter 1 · What happened</small><h1>' + (global ? 'Search results' : esc(E.monthLabel(mk, true))) + '</h1></div></div>';
    h += '<div class="card"><div class="kpis" style="margin:0"><div class="kpi"><small>In</small><b class="amt ok">' + esc(E.short(tin)) + '</b></div><div class="kpi"><small>Out</small><b class="amt over">' + esc(E.short(tout)) + '</b></div><div class="kpi"><small>Net</small><b class="amt ' + (tin - tout >= 0 ? 'ok' : 'over') + '">' + esc(E.short(tin - tout)) + '</b></div></div>' +
      (!global ? '<div style="margin-top:14px">' + heat(M, today, date) + '</div>' : '') + '</div>';
    h += '<form class="search" data-submit="actSearch"><span>' + icon('search', 18) + '</span><input name="q" value="' + esc(q) + '" placeholder="Search notes, categories, accounts" enterkeyhint="search"></form>';
    h += '<div class="chips">' + ['all', 'expense', 'income', 'transfer'].map(t => '<button class="' + (typeF === t ? 'on' : '') + '" data-act="nav" data-to="' + link({ type: t === 'all' ? '' : t }) + '">' + t[0].toUpperCase() + t.slice(1) + '</button>').join('') +
      [['cat', cat], ['account', accF], ['date', date ? E.dateLabel(date) : ''], ['q', q ? '“' + q + '”' : '']].filter(x => x[1]).map(([k, v]) => '<button class="on" data-act="nav" data-to="' + link({ [k]: '' }) + '">' + esc(v) + ' ' + icon('x', 12) + '</button>').join('') + '</div>';
    if (!list.length) return h + '<div class="empty card"><div class="mid">Nothing here</div>' + (global || cat || accF || date ? 'Try clearing a filter.' : 'No entries for ' + esc(E.monthLabel(mk, true)) + '. Tap + to add one.') + '</div>';
    let day = '', html = '';
    shown.forEach(t => {
      if (t.date !== day) { day = t.date; const dsum = E.sum(shown.filter(x => x.date === day && E.txType(x) === 'expense'), x => x.amount); html += '<div class="daybar"><span>' + esc(day === today ? 'Today' : E.dateLabel(day)) + '</span><span class="amt">' + (dsum ? esc(E.short(dsum)) : '') + '</span></div>'; }
      const k = E.txType(t), tier = k === 'expense' ? (E.isLoanTx(t) ? 'loan' : E.tierOf(st, t.category, E.monthOf(t.date), t.subcategory)) : '';
      const title = t.note || t.subcategory || t.category || (k === 'transfer' ? 'Transfer' : 'Entry');
      html += '<button class="txrow" data-act="editTx" data-id="' + esc(t.id) + '"><span class="ico">' + esc((t.category || (k === 'transfer' ? '⇄' : '?')).slice(0, 2).toUpperCase()) + '</span><span class="grow"><b style="font-weight:600">' + esc(title) + '</b>' + (t.recurringOccurrenceId ? ' <span class="mute">' + icon('repeat', 12) + '</span>' : '') + '<br><span class="sub">' + (tier ? dot(tier) + ' ' : '') + esc(k === 'transfer' ? t.account + ' → ' + t.toAccount : [t.category, t.account].filter(Boolean).join(' · ')) + '</span></span><b class="amt ' + (k === 'income' ? 'ok' : '') + '">' + (k === 'income' ? '+' : k === 'transfer' ? '' : '−') + esc(E.inr(t.amount)) + '</b></button>';
    });
    h += '<div class="card" style="padding:4px 16px">' + html + '</div>';
    if (list.length > shown.length) h += '<button class="btn block" data-act="moreTx">Show more (' + (list.length - shown.length) + ' left)</button>';
    return h;
  }
  acts.actSearch = f => { const v = f.elements.q.value.trim(); FT2.go('#/spend/entries' + (v ? '?q=' + encodeURIComponent(v) : '')); };
  acts.moreTx = () => { limit += 120; FT2.render(true); };

  function status() {
    const st = S(), today = FT2.today(), mk = A.month || FT2.curMonth(), M = E.monthModel(st, mk, today), isCur = mk === FT2.curMonth();
    const sp = isCur ? E.safeToSpend(st, today) : null, monthPct = M.dim ? M.dom / M.dim * 100 : 0;
    const planTotal = M.plannedTotal || M.requiredTotal, planSpent = M.expense - M.tiers.saving, used = planTotal ? planSpent / planTotal * 100 : 0;
    const over = M.rows.filter(x => x.planned > 0 && x.actual > x.planned && x.tier !== 'saving'), tone = !planTotal ? '' : used > 100 ? 'over' : isCur && used > monthPct + 3 ? 'watch' : '';
    let h = seg('status') + '<div class="hello"><div><small>Chapter 2 · Is it on plan</small><h1>Spend status</h1></div></div>';
    h += '<div class="card"><div class="row sb"><div><div class="sub">Plan used · ' + esc(E.monthLabel(mk, true)) + '</div><div class="big amt ' + (tone === 'over' ? 'over' : tone === 'watch' ? 'watch' : '') + '">' + (planTotal ? Math.round(used) + '%' : '—') + '</div></div><div style="text-align:right" class="sub">of ' + esc(E.short(planTotal)) + ' plan<br>' + esc(E.short(planSpent)) + ' spent</div></div><div style="margin-top:12px">' + meter(used, { marker: isCur ? monthPct : null, tone }) + '</div>' +
      (isCur ? '<p class="mute" style="margin-top:8px">The tick is where you should be today (' + Math.round(monthPct) + '% through the month).</p>' : '') +
      (sp && !sp.none ? '<div class="bridge">' + icon('chevD', 16) + '<span>After ' + esc(E.short(sp.committed)) + ' still committed, ' + (sp.free >= 0 ? '<b class="ok">' + esc(E.short(sp.free)) + '</b> is free this month, ' + esc(E.inr(Math.max(0, sp.left))) + ' of it today.' : '<b class="over">you are ' + esc(E.short(-sp.free)) + ' short</b> for the month.') + '</span></div>' : '') + '</div>';
    if (over.length) h += '<div class="card"><h3>' + icon('alert', 16) + ' Over plan</h3><div class="list">' + over.map(x => '<a class="li" href="#/spend/entries?cat=' + encodeURIComponent(x.category) + '">' + dot(x.tier) + '<span class="grow"><span class="t">' + esc(x.category) + '</span><br><span class="sub">' + esc(E.short(x.actual)) + ' of ' + esc(E.short(x.planned)) + '</span></span><b class="amt over">+' + esc(E.short(x.actual - x.planned)) + '</b>' + icon('chevR', 16) + '</a>').join('') + '</div></div>';
    h += '<div class="sec"><h2>By type of spending</h2><a href="#/plan/budget">Edit targets</a></div><div class="card" style="padding:4px 16px"><div class="list">' + E.TIERS.map(t => {
      const rows = M.rows.filter(x => x.tier === t); if (!rows.length) return ''; const pl = E.sum(rows, x => x.planned), ac = E.sum(rows, x => x.actual);
      return '<div class="li" style="display:block"><div class="row sb"><span class="t">' + dot(t) + ' ' + esc(E.TIER_LABEL[t]) + '</span><span class="amt">' + esc(E.short(ac)) + '<span class="mute">' + (pl ? ' / ' + esc(E.short(pl)) : '') + '</span></span></div><div style="margin-top:7px">' + meter(pl ? ac / pl * 100 : 0, { marker: isCur && pl ? monthPct : null, color: FT2.TIER_COLOR[t], tone: pl && ac > pl ? 'over' : '' }) + '</div></div>';
    }).join('') + '</div></div>';
    return h;
  }
})(typeof self !== 'undefined' ? self : this);
