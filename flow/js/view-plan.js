/* FinTrack Flow — Plan: Budget (chapter 2), Recurring, Goals & safety net (chapter 6). */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, dot, chip, meter, ring, ribbon, field, opts, sheet, toast, tone } = FT2;
  const S = () => store.state;
  const NATURES = [['essential', 'Essential — must pay'], ['flexible', 'Flexible — needed, adjustable'], ['avoidable', 'Avoidable — nice to have'], ['positive', 'Saving — builds wealth']];

  const tabs = cur => '<div class="tabs">' + [['budget', 'Budget'], ['recurring', 'Recurring'], ['goals', 'Goals']].map(([k, l]) => '<a class="' + (cur === k ? 'on' : '') + '" href="#/plan/' + k + '">' + l + '</a>').join('') + '</div>';
  FT2.views.plan = function (r) {
    if (store.isEmpty()) return FT2.welcome();
    const t = r.path[1] || A.planTab || 'budget'; A.planTab = t;
    return (t === 'recurring' ? recurringTab() : t === 'goals' ? goalsTab() : budgetTab()) ;
  };

  /* ---------------- budget ---------------- */
  function budgetTab() {
    const st = S(), today = FT2.today(), mk = A.month || FT2.curMonth(), M = E.monthModel(st, mk, today), isCur = mk === FT2.curMonth();
    const sp = isCur ? E.safeToSpend(st, today) : null, monthPct = M.dim ? M.dom / M.dim * 100 : 0;
    const planTotal = M.plannedTotal || M.requiredTotal, planSpent = M.expense - M.tiers.saving, used = planTotal ? planSpent / planTotal * 100 : 0;
    let h = ribbon('spend') + tabs('budget') + '<h1 class="mid" style="margin-bottom:4px">Spend status</h1>';
    h += '<div class="card"><div class="row sb"><div><div class="sub">Plan used · ' + esc(E.monthLabel(mk, true)) + '</div><div class="big amt ' + (used > monthPct + 12 && isCur ? 'over' : '') + '" style="font-size:28px">' + (planTotal ? Math.round(used) + '%' : '—') + '</div></div><div style="text-align:right"><div class="sub">of ' + esc(E.short(planTotal)) + ' plan</div><div class="sub">' + esc(E.short(planSpent)) + ' spent</div></div></div><div style="margin-top:10px">' + meter(used, { marker: isCur ? monthPct : null, tone: used > 100 ? 'over' : used > monthPct + 3 && isCur ? 'watch' : '' }) + '</div>' +
      (isCur ? '<p class="mute" style="margin-top:8px">The tick marks where you should be today (' + Math.round(monthPct) + '% through the month).</p>' : '') +
      (sp && !sp.none ? '<div class="bridge">' + icon('chevD', 16) + '<span>After ' + esc(E.short(sp.committed)) + ' still committed, ' + (sp.free >= 0 ? '<b class="ok">' + esc(E.short(sp.free)) + '</b> is free to spend this month — ' + esc(E.inr(Math.max(0, sp.left))) + ' today.' : '<b class="over">you are ' + esc(E.short(-sp.free)) + ' short</b>.') + '</span></div>' : '') + '</div>';
    E.TIERS.forEach(tier => {
      const rows = M.rows.filter(x => x.tier === tier); if (!rows.length) return;
      const tp = E.sum(rows, x => x.planned), ta = E.sum(rows, x => x.actual);
      h += '<div class="sec"><h2>' + dot(tier) + ' ' + esc(E.TIER_LABEL[tier]) + '</h2><span class="mute amt">' + esc(E.short(ta)) + (tp ? ' of ' + esc(E.short(tp)) : '') + '</span></div><div class="card" style="padding:4px 16px"><div class="list">' +
        rows.map(x => '<button class="li" style="width:100%;text-align:left;display:block" data-act="editBudget" data-cat="' + esc(x.category) + '"><div class="row sb"><span class="t">' + esc(x.category) + '</span><span class="amt">' + esc(E.inr(x.actual)) + '<span class="mute"> / ' + (x.planned ? esc(E.short(x.planned)) : 'no target') + '</span></span></div><div style="margin:7px 0 5px">' + meter(x.planned ? x.usedPct : 0, { marker: isCur && x.planned ? monthPct : null, tone: x.status.tone === 'over' ? 'over' : x.status.tone === 'watch' ? 'watch' : '' }) + '</div><div class="row sb">' + chip(x.status.label, x.status.tone) + (x.required && x.required !== x.planned ? '<span class="mute">must pay ' + esc(E.short(x.required)) + '</span>' : '<span></span>') + '</div></button>').join('') + '</div></div>';
    });
    h += '<button class="btn block" data-act="editBudget" data-cat="">' + icon('plus', 16) + ' Add a category budget</button>';
    return h;
  }
  acts.editBudget = el => {
    const cat = el.dataset.cat, mk = A.month || FT2.curMonth(), st = S(), M = E.monthModel(st, mk, FT2.today()), row = cat ? M.rows.find(r => E.norm(r.category) === E.norm(cat)) : null;
    const natVal = row ? (row.nature || ({ essential: 'essential', flexible: 'flexible', avoidable: 'avoidable', saving: 'positive', loan: 'essential' }[row.tier])) : 'flexible';
    sheet.open('<h2>' + (row ? esc(row.category) : 'New category budget') + '</h2><form data-submit="saveBudget" data-orig="' + esc(cat) + '">' +
      (row ? '' : field('Category', '<select name="category">' + opts(st.expenseCategories.filter(c => !M.rows.some(r => E.norm(r.category) === E.norm(c) && r.hasBudget)), '') + '</select>')) +
      '<div class="two">' + field('Must pay (required)', '<input name="req" inputmode="decimal" value="' + (row ? Math.round(row.required) : '') + '" placeholder="0">', 'The least you need to spend') + field('Plan (comfortable)', '<input name="plan" inputmode="decimal" value="' + (row ? Math.round(row.planned) : '') + '" placeholder="0">', 'Never lower than required') + '</div>' +
      field('This category is', '<select name="nature">' + NATURES.map(([v, l]) => '<option value="' + v + '"' + (v === natVal ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>', 'Decides whether it counts as committed or adjustable everywhere in the app.') +
      '<p class="mute" style="margin-bottom:12px">Applies to ' + esc(E.monthLabel(mk, true)) + ' and carries to later months you have not edited.</p>' +
      '<div class="row" style="gap:8px">' + (row && row.hasBudget ? '<button type="button" class="btn dng" data-act="delBudget" data-cat="' + esc(row.category) + '">' + icon('trash', 16) + '</button>' : '') + '<button class="btn pri grow" type="submit">Save</button></div></form>', { title: 'Budget' });
  };
  acts.saveBudget = f => {
    const mk = A.month || FT2.curMonth(), category = f.dataset.orig || f.elements.category.value; if (!category) return toast('Pick a category', { error: true });
    const req = E.num(f.elements.req.value), plan = E.num(f.elements.plan.value);
    store.commit(s => E.setBudget(s, mk, { category, requiredAmount: req, plannedAmount: plan, nature: f.elements.nature.value }), 'budget'); sheet.close(); toast('Budget saved', { undo: true }); FT2.render(true);
  };
  acts.delBudget = el => { const mk = A.month || FT2.curMonth(); store.commit(s => E.deleteBudget(s, mk, el.dataset.cat), 'delete budget'); sheet.close(); toast('Removed from budget', { undo: true }); FT2.render(true); };

  /* ---------------- recurring ---------------- */
  function recRow(x, paid) {
    const r = x.r, v = x.v, inc = x.type === 'income', tier = inc ? '' : E.tierOf(S(), r.category, E.monthOf(r.nextDate), r.subcategory);
    return '<div class="li">' + (tier ? dot(tier) : '<i class="tdot" style="--c:var(--mint)"></i>') + '<button class="grow" style="text-align:left" data-act="editRec" data-id="' + esc(r.id) + '"><span class="t">' + esc(r.name) + '</span> ' + (r.variable ? '<span class="chip">varies</span>' : '') + '<br><span class="sub">' + esc(r.frequency || 'Monthly') + ' · ' + (paid ? (v.rolled ? 'next ' : 'paid · next ') : 'due ') + esc(E.dateLabel(r.nextDate)) + (v.partial ? ' · part-paid ' + esc(E.short(v.paidAmt)) : '') + '</span></button><span class="r"><b class="amt ' + (inc ? 'ok' : '') + '">' + esc(E.inr(r.amount)) + '</b><br>' +
      (paid ? '<button class="chip" data-act="undoRec" data-id="' + esc(r.id) + '">Undo</button>' : '<button class="chip ' + (r.nextDate < FT2.today() ? 'over' : 'info') + '" data-act="payRec" data-id="' + esc(r.id) + '">' + (inc ? 'Received' : 'Paid') + '</button>') + '</span></div>';
  }
  function recurringTab() {
    const st = S(), today = FT2.today(), all = E.recurringBills(st, today), pend = all.filter(x => !x.v.paid).sort((a, b) => (a.r.nextDate < b.r.nextDate ? -1 : 1)), done = all.filter(x => x.v.paid);
    const dismissed = (store.meta().dismissedRec || []), sug = E.detectRecurring(st, today, dismissed);
    const outTot = E.sum(pend.filter(x => x.type === 'expense'), x => Math.max(0, E.num(x.r.amount) - x.v.paidAmt));
    let h = tabs('recurring') + '<h1 class="mid" style="margin-bottom:4px">Recurring</h1><p class="sub" style="margin-bottom:12px">Bills and income that repeat. Pending items count as committed in your safe-to-spend.</p>';
    h += '<div class="card"><div class="row sb"><span class="sub">Pending to pay</span><b class="amt over">' + esc(E.inr(outTot)) + '</b></div></div>';
    h += '<div class="sec"><h2>Pending <span class="mute">' + pend.length + '</span></h2><button data-act="editRec" data-id="">+ Add</button></div>' + (pend.length ? '<div class="card" style="padding:4px 16px"><div class="list">' + pend.map(x => recRow(x, false)).join('') + '</div></div>' : '<div class="card empty">Nothing pending. 🎉</div>');
    h += '<div class="sec"><button style="font-size:17px;font-weight:700;color:var(--ink)" data-act="toggleOpen" data-key="recPaid">Paid ' + '<span class="mute">' + done.length + '</span> ' + icon(A.open.recPaid ? 'chevD' : 'chevR', 16) + '</button></div>' + (A.open.recPaid && done.length ? '<div class="card" style="padding:4px 16px"><div class="list">' + done.map(x => recRow(x, true)).join('') + '</div></div>' : '');
    if (sug.length) h += '<div class="sec"><h2>Looks recurring <span class="mute">' + sug.length + '</span></h2></div><div class="card" style="padding:4px 16px"><div class="list">' + sug.map((s, i) => '<div class="li"><span class="grow"><span class="t">' + esc(s.name) + '</span><br><span class="sub">' + s.months + ' months in a row · about ' + esc(E.inr(s.amount)) + ' around the ' + s.day + (['th', 'st', 'nd', 'rd'][(s.day % 100 > 10 && s.day % 100 < 14) ? 0 : s.day % 10 < 4 ? s.day % 10 : 0]) + '</span></span><button class="btn sm pri" data-act="addSug" data-i="' + i + '">Add</button><button class="iconbtn" data-act="dismissSug" data-key="' + esc(s.key) + '" aria-label="Dismiss">' + icon('x', 16) + '</button></div>').join('') + '</div></div>';
    FT2.cache.sug = sug;
    return h;
  }
  acts.addSug = el => { const s = FT2.cache.sug[Number(el.dataset.i)]; if (!s) return; store.commit(st => { st.recurring.push({ id: 'rec_' + Date.now().toString(36), name: s.name, type: s.type, amount: s.amount, frequency: 'Monthly', nextDate: E.nextDue('Monthly', s.lastDate), category: s.category, subcategory: s.subcategory, account: s.account, variable: s.variable, paidOccurrences: [s.lastDate], lastRecordedDate: s.lastDate }); }, 'add recurring'); toast('Added ' + s.name, { undo: true }); FT2.render(true); };
  acts.dismissSug = el => { const d = (store.meta().dismissedRec || []).concat(el.dataset.key); store.setMeta({ dismissedRec: d }); FT2.render(true); };
  acts.editRec = el => {
    const id = el.dataset.id, st = S(), r = id ? st.recurring.find(x => x.id === id) : null, accs = st.accounts.map(a => a.name), today = FT2.today(), type = r ? String(r.type).toLowerCase() : 'expense';
    sheet.open('<h2>' + (r ? 'Edit recurring' : 'New recurring') + '</h2><form data-submit="saveRecSched" data-id="' + esc(id) + '">' +
      field('Name', '<input name="name" value="' + esc(r ? r.name : '') + '" placeholder="Rent, Netflix, Salary…" autofocus>') +
      '<div class="two">' + field('Type', '<select name="type"><option value="expense"' + (type === 'expense' ? ' selected' : '') + '>Expense</option><option value="income"' + (type === 'income' ? ' selected' : '') + '>Income</option></select>') + field('Amount', '<input name="amount" inputmode="decimal" value="' + (r ? r.amount : '') + '">') + '</div>' +
      '<div class="two">' + field('Repeats', '<select name="frequency">' + opts(['Monthly', 'Weekly', 'Quarterly', 'Annual'], r ? r.frequency : 'Monthly') + '</select>') + field('Next due', '<input type="date" name="nextDate" value="' + esc(r ? r.nextDate : today) + '">') + '</div>' +
      '<div class="two">' + field('Category', '<select name="category">' + opts(['', ...st.expenseCategories, ...st.incomeCategories.filter(c => !st.expenseCategories.includes(c))], r ? r.category : '') + '</select>') + field('Account', '<select name="account">' + opts(['', ...accs], r ? r.account : accs[0]) + '</select>') + '</div>' +
      '<label class="row" style="margin-bottom:14px"><input type="checkbox" name="variable" style="width:20px;min-height:20px"' + (r && r.variable ? ' checked' : '') + '> <span class="sub">Amount varies each time (electricity, card bill)</span></label>' +
      '<div class="row" style="gap:8px">' + (r ? '<button type="button" class="btn dng" data-act="delRec" data-id="' + esc(id) + '">' + icon('trash', 16) + '</button>' : '') + '<button class="btn pri grow" type="submit">Save</button></div></form>', { title: 'Recurring' });
  };
  acts.saveRecSched = f => {
    const id = f.dataset.id, e = f.elements, name = e.name.value.trim(), amount = E.num(e.amount.value); if (!name || !(amount > 0)) return toast('Name and amount are required', { error: true });
    store.commit(s => { const base = { name, type: e.type.value, amount, frequency: e.frequency.value, nextDate: e.nextDate.value, category: e.category.value, account: e.account.value, variable: e.variable.checked }; if (id) { const r = s.recurring.find(x => x.id === id); if (r) Object.assign(r, base); } else s.recurring.push({ id: 'rec_' + Date.now().toString(36), subcategory: '', paidOccurrences: [], lastRecordedDate: '', ...base }); }, 'recurring');
    sheet.close(); toast('Saved', { undo: true }); FT2.render(true);
  };
  acts.delRec = el => { store.commit(s => { s.recurring = s.recurring.filter(x => x.id !== el.dataset.id); }, 'delete recurring'); sheet.close(); toast('Deleted', { undo: true }); FT2.render(true); };

  /* ---------------- goals & safety net ---------------- */
  function goalsTab() {
    const st = S(), today = FT2.today(), gv = E.goalsView(st, today), emg = E.emergency(st, today, A.efMonths), story = E.story(st, today), c = story.chapters[5], proj = story.hero.projection;
    let h = ribbon('heading') + tabs('goals') + '<h1 class="mid" style="margin-bottom:4px">Where you are heading</h1><p class="sub" style="margin-bottom:12px">' + esc(c.headline) + '</p>';
    h += '<div class="card"><h3>Safety net</h3><div class="row"><div class="grow"><div class="big amt" style="font-size:26px">' + (emg.coverage == null ? '—' : emg.coverage.toFixed(1) + ' months') + '</div><div class="sub">of must-pay costs (' + esc(E.short(emg.monthlyRequired)) + '/month) covered by ' + esc(E.short(emg.liquid)) + ' in accounts</div></div>' + ring(emg.need ? Math.min(100, emg.liquid / emg.need * 100) : 0) + '</div><div class="chips" style="margin:12px 0 0">' + [3, 6, 9, 12].map(m => '<button class="' + (A.efMonths === m ? 'on' : '') + '" data-act="efMonths" data-m="' + m + '">' + m + ' mo target</button>').join('') + '</div>' + (emg.gap > 0 ? '<p class="watch" style="margin-top:8px;font-size:13px">' + esc(E.short(emg.gap)) + ' to go for a ' + A.efMonths + '-month net.</p>' : '<p class="ok" style="margin-top:8px;font-size:13px">Target reached.</p>') + '</div>';
    h += '<div class="card"><h3>Month-end cash</h3><div class="big amt ' + (proj.endBalance >= 0 ? '' : 'over') + '" style="font-size:26px">' + esc(E.inr(proj.endBalance)) + '</div><p class="sub">If optional spending continues at ' + esc(E.short(proj.optPerDay)) + '/day and all commitments are paid.</p></div>';
    h += '<div class="sec"><h2>Goals</h2><button data-act="editGoal" data-id="">+ Add goal</button></div>';
    h += gv.length ? gv.map(x => '<div class="card"><div class="row"><div class="grow"><div class="t" style="font-weight:700">' + esc(x.g.name) + '</div><div class="sub amt">' + esc(E.short(x.saved)) + ' of ' + esc(E.short(x.target)) + '</div></div>' + ring(x.pct, null, 'var(--c-save)') + '</div><div style="margin:10px 0 8px">' + meter(x.pct, { color: 'var(--c-save)' }) + '</div><div class="row sb">' + chip(x.status, x.status === 'Achieved' || x.status === 'On track' ? 'ok' : x.status === 'At risk' || x.status === 'Overdue' ? 'over' : 'watch') + '<span class="mute">' + (x.needMo != null ? 'needs ' + esc(E.short(x.needMo)) + '/mo' : '') + (x.contrib ? ' · saving ' + esc(E.short(x.contrib)) + '/mo' : '') + (x.eta && x.gap ? ' · ' + x.eta + ' mo to go' : '') + '</span></div><div class="row" style="gap:8px;margin-top:10px"><button class="btn sm pri" data-act="goalAdd" data-id="' + esc(x.g.id) + '">+ Add money</button><button class="btn sm" data-act="editGoal" data-id="' + esc(x.g.id) + '">Edit</button></div></div>').join('') : '<div class="card empty"><div class="mid">No goals yet</div>Add one and it will show up in the story.</div>';
    return h;
  }
  acts.efMonths = el => { A.efMonths = Number(el.dataset.m); FT2.render(true); };
  acts.editGoal = el => {
    const id = el.dataset.id, g = id ? S().goals.find(x => x.id === id) : null;
    sheet.open('<h2>' + (g ? 'Edit goal' : 'New goal') + '</h2><form data-submit="saveGoal" data-id="' + esc(id) + '">' + field('Name', '<input name="name" value="' + esc(g ? g.name : '') + '" autofocus>') +
      '<div class="two">' + field('Target', '<input name="target" inputmode="decimal" value="' + (g ? g.target : '') + '">') + field('Saved already', '<input name="saved" inputmode="decimal" value="' + (g ? E.num(g.manualSavedAmount != null ? g.manualSavedAmount : g.saved) : '') + '">') + '</div>' +
      '<div class="two">' + field('Target date', '<input type="date" name="targetDate" value="' + esc(g ? g.targetDate || '' : '') + '">') + field('Monthly contribution', '<input name="contrib" inputmode="decimal" value="' + (g ? g.monthlyContribution || '' : '') + '">') + '</div>' +
      '<label class="row" style="margin-bottom:14px"><input type="checkbox" name="paused" style="width:20px;min-height:20px"' + (g && g.paused ? ' checked' : '') + '> <span class="sub">Paused</span></label>' +
      '<div class="row" style="gap:8px">' + (g ? '<button type="button" class="btn dng" data-act="delGoal" data-id="' + esc(id) + '">' + icon('trash', 16) + '</button>' : '') + '<button class="btn pri grow" type="submit">Save</button></div></form>', { title: 'Goal' });
  };
  acts.saveGoal = f => {
    const id = f.dataset.id, e = f.elements, name = e.name.value.trim(), target = E.num(e.target.value); if (!name || !(target > 0)) return toast('Name and target are required', { error: true });
    store.commit(s => { const base = { name, target, saved: E.num(e.saved.value), targetDate: e.targetDate.value, monthlyContribution: E.num(e.contrib.value), paused: e.paused.checked }; if (id) { const g = s.goals.find(x => x.id === id); if (g) { Object.assign(g, base); delete g.manualSavedAmount; } } else s.goals.push({ id: 'goal_' + Date.now().toString(36), ...base }); }, 'goal');
    sheet.close(); toast('Goal saved', { undo: true }); FT2.render(true);
  };
  acts.delGoal = el => { store.commit(s => { s.goals = s.goals.filter(x => x.id !== el.dataset.id); }, 'delete goal'); sheet.close(); toast('Goal deleted', { undo: true }); FT2.render(true); };
  acts.goalAdd = el => {
    const g = S().goals.find(x => x.id === el.dataset.id); if (!g) return; const accs = S().accounts.map(a => a.name);
    sheet.open('<h2>Add to ' + esc(g.name) + '</h2><form data-submit="saveGoalAdd" data-id="' + esc(g.id) + '">' + field('Amount', '<input class="amountin" name="amount" inputmode="decimal" value="' + (g.monthlyContribution || '') + '" autofocus>') + field('From account', '<select name="account">' + opts(accs, accs[0]) + '</select>', 'Recorded as a Savings entry so your story and balances stay in sync.') + '<button class="btn pri block" type="submit">Add</button></form>', { title: 'Add money' });
  };
  acts.saveGoalAdd = f => {
    const g = S().goals.find(x => x.id === f.dataset.id), amount = E.num(f.elements.amount.value); if (!g || !(amount > 0)) return toast('Enter an amount', { error: true });
    store.commit(s => { s.tx.push({ id: 'ft2_' + Date.now().toString(36), type: 'Expense', date: FT2.today(), amount, category: 'Savings', subcategory: '', account: f.elements.account.value, toAccount: '', note: g.name }); }, 'goal money');
    sheet.close(); toast('Added ' + E.short(amount) + ' to ' + g.name, { undo: true }); FT2.render(true);
  };
})(typeof self !== 'undefined' ? self : this);
