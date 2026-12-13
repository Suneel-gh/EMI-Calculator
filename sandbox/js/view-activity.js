/* FinTrack Flow — Activity (chapter 1): every entry, filterable, tied to plan tiers. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, dot, chip, ribbon, flowBar } = FT2;
  const S = () => store.state;
  let limit = 80;

  FT2.views.activity = function (r) {
    if (store.isEmpty()) return FT2.welcome();
    const st = S(), mk = A.month || FT2.curMonth(), today = FT2.today();
    const q = (r.q.q || '').trim(), cat = r.q.cat || '', typeF = r.q.type || 'all', accF = r.q.account || '';
    const M = E.monthModel(st, mk, today), global = !!q;
    let list = (global ? st.tx : M.txs).slice();
    if (cat) list = list.filter(t => E.norm(t.category) === E.norm(cat));
    if (typeF !== 'all') list = list.filter(t => E.txType(t) === typeF);
    if (accF) list = list.filter(t => t.account === accF || t.toAccount === accF);
    if (q) { const n = q.toLowerCase(); list = list.filter(t => (t.note + ' ' + t.category + ' ' + t.subcategory + ' ' + t.account).toLowerCase().includes(n)); }
    list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
    const shown = list.slice(0, limit);
    const link = (patch) => { const o = { q, cat, type: typeF === 'all' ? '' : typeF, account: accF, ...patch }; const s = Object.entries(o).filter(([, v]) => v).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'); return '#/activity' + (s ? '?' + s : ''); };
    const tot = { in: E.sum(list.filter(t => E.txType(t) === 'income'), t => t.amount), out: E.sum(list.filter(t => E.txType(t) === 'expense'), t => t.amount) };
    let h = ribbon('transactions') + '<h1 class="mid" style="margin-bottom:4px">Transactions</h1><p class="sub" style="margin-bottom:12px">' + (global ? 'Search across all time' : esc(E.monthLabel(mk, true))) + ' · ' + list.length + ' entr' + (list.length === 1 ? 'y' : 'ies') + '</p>';
    h += '<div class="card"><div class="kpis" style="margin:0"><div class="kpi"><small>In</small><b class="amt ok">' + esc(E.short(tot.in)) + '</b></div><div class="kpi"><small>Out</small><b class="amt over">' + esc(E.short(tot.out)) + '</b></div><div class="kpi"><small>Net</small><b class="amt ' + (tot.in - tot.out >= 0 ? 'ok' : 'over') + '">' + esc(E.short(tot.in - tot.out)) + '</b></div></div>' +
      (!global && !cat && M.expense ? '<div style="margin-top:12px">' + flowBar(E.TIERS.map(t => ({ tier: t, label: E.TIER_LABEL[t], spent: M.tiers[t], upcoming: 0 })), M.expense) + '<p class="mute" style="margin-top:6px">How this month\'s spending splits: loans · essentials · flexible · avoidable · savings</p></div>' : '') + '</div>';
    h += '<form class="search" data-submit="actSearch"><span>' + icon('search', 18) + '</span><input name="q" value="' + esc(q) + '" placeholder="Search notes, categories, accounts" enterkeyhint="search"></form>';
    h += '<div class="chips">' + ['all', 'expense', 'income', 'transfer'].map(t => '<button class="' + (typeF === t ? 'on' : '') + '" data-act="nav" data-to="' + link({ type: t === 'all' ? '' : t }) + '">' + t[0].toUpperCase() + t.slice(1) + '</button>').join('') +
      (cat ? '<button class="on" data-act="nav" data-to="' + link({ cat: '' }) + '">' + esc(cat) + ' ' + icon('x', 12) + '</button>' : '') + (accF ? '<button class="on" data-act="nav" data-to="' + link({ account: '' }) + '">' + esc(accF) + ' ' + icon('x', 12) + '</button>' : '') + (q ? '<button class="on" data-act="nav" data-to="' + link({ q: '' }) + '">“' + esc(q) + '” ' + icon('x', 12) + '</button>' : '') + '</div>';
    if (!list.length) return h + '<div class="empty card"><div class="mid">Nothing here</div>' + (global || cat || accF ? 'Try clearing a filter.' : 'No entries for ' + esc(E.monthLabel(mk, true)) + '. Tap + to add one.') + '</div>';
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
  };
  acts.actSearch = f => { const v = f.elements.q.value.trim(); FT2.go('#/activity' + (v ? '?q=' + encodeURIComponent(v) : '')); };
  acts.moreTx = () => { limit += 120; FT2.render(true); };
  FT2.afterRender = FT2.afterRender || function () { limit = Math.max(80, limit); };
})(typeof self !== 'undefined' ? self : this);
