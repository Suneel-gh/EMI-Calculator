/* FinTrack Flow — model layer (extends FTE from engine.js).
 * month model, budget status, safe-to-spend, money flow, savings opportunities, what-if, impact preview, story.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else factory(root.FTE);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const { num, norm, sum, clamp, monthOf, dayOf, addMonths, daysIn, monthEnd, addDays, diffDays, dateIn, txType, inr, short } = E;

  /* ---------- one classification used EVERYWHERE ---------- */
  const TIERS = ['loan', 'essential', 'flexible', 'avoidable', 'saving'];
  const TIER_LABEL = { loan: 'Loans & EMI', essential: 'Essentials', flexible: 'Flexible needs', avoidable: 'Avoidable', saving: 'Savings' };
  const TIER_HELP = { loan: 'EMIs on your loans', essential: 'Rent, bills, insurance — must be paid', flexible: 'Groceries, fuel, health — needed but adjustable', avoidable: 'Shopping, dining out, subscriptions — your lever', saving: 'Money set aside for the future' };
  const REQ_RE = /\b(emi|loan|rent|insurance|premium|tax|tuition|school|mortgage|maintenance|electricity|utilities|utility|water|bills?)\b/i;
  const SAV_RE = /saving|investment|emergency fund|\bsip\b|mutual fund|fixed deposit|recurring deposit/i;
  const AVOID_RE = /gift|entertainment|shopping|subscription|holiday|outing|luxury|apparel|styling|movie|party|dining out/i;
  const FLEX_RE = /grocer|fuel|food|travel|transport|commute|medical|health|household|personal care|miscellaneous/i;
  const NATURE_TIER = { essential: 'essential', flexible: 'flexible', avoidable: 'avoidable', positive: 'saving' };

  function budgetRows(S, mk) {
    const b = S.budgets || {};
    if (Array.isArray(b[mk]) && b[mk].length) return b[mk];
    const prior = Object.keys(b).filter(k => k < mk && Array.isArray(b[k]) && b[k].length).sort().pop();
    return prior ? b[prior] : [];
  }
  const rowReq = r => num(r.requiredAmount != null ? r.requiredAmount : (r.required != null ? r.required : r.plannedAmount));
  const rowPlan = r => num(r.plannedAmount != null ? r.plannedAmount : (r.planned != null ? r.planned : r.requiredAmount));
  function tierOf(S, category, mk, subcategory) {
    const key = norm(category);
    if (key === 'emi') return 'loan';
    const beh = S.behaviours && S.behaviours[key];
    if (beh && NATURE_TIER[beh]) return NATURE_TIER[beh];
    const row = mk ? budgetRows(S, mk).find(r => norm(r.category) === key) : null;
    if (row && NATURE_TIER[row.nature]) return NATURE_TIER[row.nature];
    const text = category + ' ' + (subcategory || '');
    if (SAV_RE.test(text)) return 'saving';
    if (REQ_RE.test(category)) return 'essential';
    if (AVOID_RE.test(text)) return 'avoidable';
    if (FLEX_RE.test(text)) return 'flexible';
    return 'flexible';
  }
  const isLoanTx = t => norm(t.category) === 'emi' || !!t.emiLoanKey;

  /* ---------- month model ---------- */
  function monthModel(S, mk, today) {
    const cur = monthOf(today), isCur = mk === cur, isPast = mk < cur, dim = daysIn(mk);
    const dom = isCur ? dayOf(today) : isPast ? dim : 0;
    const txs = S.tx.filter(t => monthOf(t.date) === mk);
    const inc = txs.filter(t => txType(t) === 'income'), exp = txs.filter(t => txType(t) === 'expense'), trf = txs.filter(t => txType(t) === 'transfer');
    const income = sum(inc, t => t.amount), expense = sum(exp, t => t.amount);
    const byCat = {}, tiers = { loan: 0, essential: 0, flexible: 0, avoidable: 0, saving: 0 }, daily = new Array(dim).fill(0), dailyOpt = new Array(dim).fill(0);
    exp.forEach(t => {
      const cat = t.category || 'Uncategorised';
      const tier = isLoanTx(t) ? 'loan' : tierOf(S, cat, mk, t.subcategory);
      const c = byCat[cat] || (byCat[cat] = { category: cat, tier, actual: 0, count: 0, subs: {}, last: '' });
      c.actual += t.amount; c.count++; if (t.date > c.last) c.last = t.date;
      const sn = t.subcategory || 'General'; c.subs[sn] = (c.subs[sn] || 0) + t.amount;
      tiers[tier] += t.amount;
      const d = dayOf(t.date) - 1; if (d >= 0 && d < dim) { daily[d] += t.amount; if (tier === 'flexible' || tier === 'avoidable') dailyOpt[d] += t.amount; }
    });
    // budget join
    const rows = budgetRows(S, mk).map(r => {
      const cat = r.category, key = norm(cat), c = Object.values(byCat).find(x => norm(x.category) === key);
      const tier = c ? c.tier : tierOf(S, cat, mk), actual = c ? c.actual : 0, required = rowReq(r), planned = Math.max(rowPlan(r), required);
      return { category: cat, tier, required, planned, actual, left: planned - actual, usedPct: pct(actual, planned || required), nature: r.nature || '', status: budgetStatus(tier, actual, required, planned), hasBudget: true };
    });
    Object.values(byCat).forEach(c => { if (!rows.some(r => norm(r.category) === norm(c.category))) rows.push({ category: c.category, tier: c.tier, required: 0, planned: 0, actual: c.actual, left: 0, usedPct: 0, nature: '', status: { label: 'No target set', tone: 'mute' }, hasBudget: false }); });
    rows.sort((a, b) => b.actual - a.actual);
    const plannedTotal = sum(rows.filter(r => r.tier !== 'saving'), r => r.planned), requiredTotal = sum(rows.filter(r => r.tier !== 'saving'), r => r.required);
    const optSoFar = tiers.flexible + tiers.avoidable;
    const pace = dom >= 7 && isCur ? expense / dom * dim : null;
    return {
      mk, isCur, isPast, dim, dom, income, expense, net: income - expense, txCount: txs.length, incomeCount: inc.length, expCount: exp.length, transfers: sum(trf, t => t.amount), transferCount: trf.length,
      byCat, rows, tiers, daily, dailyOpt, plannedTotal, requiredTotal, optSoFar, pace, txs, biggest: exp.slice().sort((a, b) => b.amount - a.amount)[0] || null,
      avgPerDay: dom ? expense / dom : 0, noSpendDays: daily.slice(0, Math.max(dom, 0)).filter(v => v === 0).length,
    };
  }
  const pct = E.pct;
  function budgetStatus(tier, actual, required, planned) {
    if (tier === 'saving') return actual >= planned && planned > 0 ? { label: 'Stretch target met', tone: 'ok' } : actual >= required && required > 0 ? { label: 'Target met', tone: 'ok' } : { label: 'Building', tone: 'info' };
    if (!planned && !required) return { label: 'No target set', tone: 'mute' };
    if (actual > planned && planned > 0) return { label: 'Over plan', tone: 'over' };
    if (tier === 'essential' || tier === 'loan') return actual >= required ? { label: 'Required met', tone: 'ok' } : { label: 'Yet to meet required', tone: 'watch' };
    if (planned && actual >= planned * 0.8) return { label: 'Nearly at plan', tone: 'watch' };
    return { label: 'On track', tone: 'ok' };
  }
  function monthsHistory(S, today, n) { // complete months before current, newest last
    const cur = monthOf(today), out = [];
    for (let i = n; i >= 1; i--) out.push(monthModel(S, addMonths(cur, -i), today));
    return out;
  }
  function avgComplete(S, today, n, f) {
    const hist = monthsHistory(S, today, n).filter(m => m.txCount > 0);
    return hist.length ? sum(hist, f) / hist.length : 0;
  }

  /* ---------- upcoming obligations ---------- */
  function upcoming(S, today, mk) {
    mk = mk || monthOf(today); const end = monthEnd(mk), loans = E.loanStates(S, today), items = [];
    loans.forEach(L => { if (L.active && L.pending > 0.5) { const day = L.dueDay ? Math.min(L.dueDay, E.daysIn(mk)) : E.daysIn(mk); items.push({ kind: 'emi', name: L.name, amount: L.pending, date: dateIn(mk, day), tier: 'loan', key: L.key, auto: L.autoPay }); } });
    E.recurringBills(S, today).forEach(({ r, v, type }) => {
      let d = r.nextDate, n = 0, first = true;
      while (d <= end && n < 40) {
        const skip = first && v.paid && v.rolled;
        if (!skip && !(first && v.paid)) {
          const amount = first ? Math.max(0, num(r.amount) - v.paidAmt) : num(r.amount);
          if (amount > 0.5) items.push({ kind: type === 'income' ? 'income' : 'bill', name: r.name, amount, date: d, tier: type === 'income' ? 'income' : tierOf(S, r.category, mk, r.subcategory), category: r.category, id: r.id, variable: !!r.variable });
        }
        first = false; d = E.nextDue(r.frequency, d); n++;
      }
    });
    return items.sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  /* ---------- the money picture for a month: spent + still-to-come per tier, income, left ---------- */
  function picture(S, mk, today) {
    const M = monthModel(S, mk, today), cur = monthOf(today), isCur = mk === cur;
    const ups = isCur ? upcoming(S, today, mk) : [];
    const upTier = { loan: 0, essential: 0, flexible: 0, avoidable: 0, saving: 0 }, billCats = new Set();
    let incomeDue = 0;
    ups.forEach(u => { if (u.kind === 'income') incomeDue += u.amount; else { upTier[u.tier] += u.amount; if (u.kind === 'bill') billCats.add(norm(u.category)); } });
    // remaining essential budget that has no schedule/loan behind it, and unmet savings plans
    let essentialRemainder = 0, savingRemainder = 0; const remainderRows = [];
    if (isCur) M.rows.forEach(r => {
      if (!r.hasBudget) return;
      if (r.tier === 'essential' && r.required > 0 && !billCats.has(norm(r.category))) { const rem = Math.max(0, r.required - r.actual); if (rem > 0.5) { essentialRemainder += rem; remainderRows.push({ category: r.category, amount: rem, tier: 'essential' }); } }
      if (r.tier === 'saving') { const target = r.required || r.planned, rem = Math.max(0, target - r.actual); if (rem > 0.5) { savingRemainder += rem; remainderRows.push({ category: r.category, amount: rem, tier: 'saving' }); } }
    });
    upTier.essential += essentialRemainder; upTier.saving += savingRemainder;
    let expected = M.income + incomeDue, estimated = false;
    if (isCur && M.income + incomeDue < 1) { expected = E.num(avgComplete(S, today, 3, m => m.income)); estimated = expected > 0; }
    if (!isCur) expected = M.income;
    const segs = TIERS.map(t => ({ tier: t, label: TIER_LABEL[t], spent: M.tiers[t], upcoming: upTier[t], total: M.tiers[t] + upTier[t] }));
    const committed = sum(segs, s => s.upcoming);
    const allocated = sum(segs, s => s.total);
    const left = expected - allocated;
    return { M, ups, incomeDue, expected, estimated, segs, committed, allocated, left, essentialRemainder, savingRemainder, remainderRows, upTier };
  }

  /* ---------- safe to spend ---------- */
  function safeToSpend(S, today) {
    const mk = monthOf(today), P = picture(S, mk, today), M = P.M, dim = M.dim, dom = M.dom, daysLeft = dim - dom + 1;
    const optToday = sum(M.txs.filter(t => t.date === today && txType(t) === 'expense' && !isLoanTx(t)), t => { const tr = tierOf(S, t.category, mk, t.subcategory); return tr === 'flexible' || tr === 'avoidable' ? t.amount : 0; });
    const free = P.expected - M.expense - P.committed;
    const allowance = Math.max(0, free + optToday) / Math.max(1, daysLeft);
    const left = allowance - optToday;
    const none = P.expected < 1 && M.expense < 1;
    const state = none ? 'none' : free < 0 ? 'over' : left < 0 ? 'overToday' : left < allowance * 0.4 ? 'tight' : 'ok';
    const bal = E.balances(S), cash = sum(Object.values(bal).filter(v => v > 0));
    const mustPay = sum(P.ups.filter(u => u.kind !== 'income' && u.tier !== 'saving' && u.tier !== 'flexible' && u.tier !== 'avoidable'), u => u.amount) + P.essentialRemainder;
    return { none, state, free, allowance, left, optToday, daysLeft, expected: P.expected, estimated: P.estimated, spent: M.expense, committed: P.committed, cash, mustPay, cashShort: cash < mustPay, picture: P };
  }

  /* ---------- where you'll land ---------- */
  function projection(S, today) {
    const sp = safeToSpend(S, today), M = sp.picture.M, dim = M.dim, dom = M.dom;
    const optPerDay = dom >= 3 ? M.optSoFar / dom : 0, optRest = optPerDay * Math.max(0, dim - dom);
    const endNet = sp.expected - M.expense - sp.committed - optRest;
    const liquidNow = E.liquid(S);
    const incomeDue = sp.picture.incomeDue;
    const endBalance = liquidNow + incomeDue - sp.committed - optRest;
    return { optPerDay, optRest, endNet, endBalance, liquidNow };
  }

  /* ---------- savings opportunities (ranked, each with a ₹ impact and a way to act) ---------- */
  const FEE_RE = /fee|penalt|late|charge|fine|interest charged|overlimit/i;
  const SUB_RE = /subscription|netflix|prime|hotstar|spotify|youtube|disney|zee5|sonyliv|jio ?cinema|apple|icloud|google one|gym|membership/i;
  function opportunities(S, today) {
    const cur = monthOf(today), P = picture(S, cur, today), M = P.M, out = [];
    const hist = monthsHistory(S, today, 3).filter(m => m.txCount > 0);
    // 1. over plan in adjustable categories
    M.rows.filter(r => (r.tier === 'avoidable' || r.tier === 'flexible') && r.planned > 0 && r.actual > r.planned).forEach(r => {
      out.push({ id: 'over:' + r.category, kind: 'over', tier: r.tier, title: r.category + ' is ' + short(r.actual - r.planned) + ' over plan', detail: short(r.actual) + ' spent against a ' + short(r.planned) + ' plan.', monthly: r.actual - r.planned, action: { label: 'See ' + r.category, route: '#/activity?cat=' + encodeURIComponent(r.category) }, tone: 'over' });
    });
    // 2. pace says it will go over
    if (M.isCur && M.dom >= 7) M.rows.filter(r => (r.tier === 'avoidable' || r.tier === 'flexible') && r.planned > 0 && r.actual <= r.planned).forEach(r => {
      const proj = r.actual / M.dom * M.dim; if (proj > r.planned * 1.1) out.push({ id: 'pace:' + r.category, kind: 'pace', tier: r.tier, title: r.category + ' is on pace to overshoot', detail: 'At this pace ' + short(proj) + ' vs a ' + short(r.planned) + ' plan.', monthly: proj - r.planned, action: { label: 'Set a daily cap', route: '#/plan/budget' }, tone: 'watch' });
    });
    // 3. growth vs your own 3-month average (no budget needed)
    if (hist.length >= 2 && M.dom >= 7) Object.values(M.byCat).filter(c => c.tier === 'avoidable' || c.tier === 'flexible').forEach(c => {
      if (out.some(o => o.id === 'over:' + c.category || o.id === 'pace:' + c.category)) return;
      const avg = sum(hist, m => (m.byCat[c.category] ? m.byCat[c.category].actual : 0)) / hist.length, proj = c.actual / M.dom * M.dim;
      if (avg > 500 && proj > avg * 1.3 && proj - avg > 1000) out.push({ id: 'growth:' + c.category, kind: 'growth', tier: c.tier, title: c.category + ' is running ' + Math.round((proj / avg - 1) * 100) + '% above your usual', detail: 'On pace for ' + short(proj) + ' vs ' + short(avg) + ' a month on average.', monthly: proj - avg, action: { label: 'See ' + c.category, route: '#/activity?cat=' + encodeURIComponent(c.category) }, tone: 'watch' });
    });
    // 4. fees & penalties (last 90 days) — pure leak
    const since = addDays(today, -90), fees = S.tx.filter(t => txType(t) === 'expense' && t.date >= since && !isLoanTx(t) && (FEE_RE.test(t.category + ' ' + t.subcategory) || /late fee|penalt|bank charge|overlimit|processing fee/i.test(t.note)));
    if (fees.length) { const total = sum(fees, t => t.amount); out.push({ id: 'fees', kind: 'fees', tier: 'avoidable', title: 'You paid ' + short(total) + ' in fees & penalties', detail: fees.length + ' charge' + (fees.length > 1 ? 's' : '') + ' in 90 days (' + [...new Set(fees.map(t => t.note || t.subcategory || t.category))].slice(0, 2).join(', ') + '). Auto-pay and reminders usually remove these.', monthly: total / 3, action: { label: 'Review charges', route: '#/activity?q=fee' }, tone: 'over' }); }
    // 5. possible double charges
    const seen = {}, dups = [];
    S.tx.filter(t => txType(t) === 'expense' && t.date >= addDays(today, -45) && !isLoanTx(t)).forEach(t => { const k = [t.date, t.amount, norm(t.note || t.category), t.account].join('|'); (seen[k] = seen[k] || []).push(t); });
    Object.values(seen).forEach(g => { if (g.length > 1) dups.push(g); });
    if (dups.length) { const amt = sum(dups, g => g[0].amount * (g.length - 1)); out.push({ id: 'dups', kind: 'dups', tier: 'avoidable', title: dups.length === 1 ? 'Possible double entry: ' + (dups[0][0].note || dups[0][0].category) : dups.length + ' possible double entries', detail: short(amt) + ' entered more than once on the same day. If it was a duplicate, delete one.', monthly: amt, action: { label: 'Check entries', route: '#/activity?q=' + encodeURIComponent(dups[0][0].note || dups[0][0].category) }, tone: 'watch' }); }
    // 6. subscriptions you could review
    const subs = E.recurringBills(S, today).filter(x => x.type === 'expense' && (SUB_RE.test(x.r.name + ' ' + x.r.subcategory) || tierOf(S, x.r.category, cur, x.r.subcategory) === 'avoidable' && /monthly/i.test(x.r.frequency || 'Monthly')));
    if (subs.length) { const mo = sum(subs, x => num(x.r.amount) * (/annual|year/i.test(x.r.frequency) ? 1 / 12 : /quarter/i.test(x.r.frequency) ? 1 / 3 : 1)); out.push({ id: 'subs', kind: 'subs', tier: 'avoidable', title: subs.length + ' recurring non-essentials cost ' + short(mo * 12) + ' a year', detail: subs.map(x => x.r.name).slice(0, 4).join(', ') + (subs.length > 4 ? '…' : '') + '. Cancel what you do not use.', monthly: mo * 0.5, action: { label: 'Review recurring', route: '#/plan/recurring' }, tone: 'info', note: 'counts half — you will likely keep some' });
    }
    // 7. put spare cash against the costliest loan
    const sp = safeToSpend(S, today), loans = E.loanStates(S, today).filter(x => x.active && x.rate > 0);
    const top = loans.slice().sort((a, b) => b.rate - a.rate)[0];
    if (top && !sp.none && top.rate >= 8) {
      const spare = Math.max(0, sp.free - num(S.settings.buffer) - Math.max(0, M.dom ? 0 : 0));
      const amt = Math.floor(Math.min(spare * 0.5, top.balanceNow * 0.25) / 1000) * 1000;
      if (amt >= 2000) { const a = E.loanSchedule(top.balanceNow, top.emi, top.rate), b = E.loanSchedule(Math.max(0, top.balanceNow - amt), top.emi, top.rate);
        if (a && b) out.push({ id: 'prepay', kind: 'prepay', tier: 'loan', title: 'Prepay ' + short(amt) + ' on ' + top.name + ' (' + top.rate + '%)', detail: 'Saves about ' + short(a.interest - b.interest) + ' interest and ' + Math.max(0, a.months - b.months) + ' months. You have ' + short(spare) + ' unspent after this month\'s commitments.', monthly: 0, oneOff: a.interest - b.interest, action: { label: 'Open loan', route: '#/loans' }, tone: 'ok' }); }
    }
    // 8. EMI load warning (not a saving, but the biggest risk)
    const inc3 = avgComplete(S, today, 3, m => m.income) || P.expected, lt = E.loanTotals(E.loanStates(S, today));
    if (inc3 > 0 && lt.emi / inc3 > 0.4) out.push({ id: 'emiload', kind: 'emiload', tier: 'loan', title: 'EMIs take ' + Math.round(lt.emi / inc3 * 100) + '% of your income', detail: 'Above 40% leaves little room for shocks. Prepaying the highest-rate loan is the lever.', monthly: 0, action: { label: 'Open loans', route: '#/loans' }, tone: 'watch', warning: true });
    const ranked = out.sort((a, b) => (b.monthly || 0) - (a.monthly || 0) || (b.oneOff || 0) - (a.oneOff || 0));
    const monthly = sum(ranked, o => o.monthly || 0);
    return { items: ranked, monthly, annual: monthly * 12 };
  }

  /* ---------- what-if: cut spend → pay loans faster ---------- */
  function payoffSim(loans, extra) {
    const L = loans.map(l => ({ bal: l.balanceNow, emi: l.emi, rate: l.rate })).filter(l => l.bal >= 1);
    let months = 0, interest = 0, rolled = 0;
    while (L.some(l => l.bal >= 0.5) && months < 600) {
      months++;
      L.forEach(l => { if (l.bal > 0) { const i = l.bal * l.rate / 1200; l.bal += i; interest += i; } });
      let pool = extra + rolled;
      L.forEach(l => { if (l.bal > 0) { const pay = Math.min(l.emi, l.bal); l.bal -= pay; pool += l.emi - pay; if (l.bal < 0.5) { l.bal = 0; l.closed = true; } } });
      // closed loans hand their EMI to the pool next month
      rolled = sum(L.filter(l => l.closed), l => l.emi);
      L.filter(l => l.bal > 0).sort((a, b) => b.rate - a.rate || a.bal - b.bal).forEach(l => { const pay = Math.min(pool, l.bal); l.bal -= pay; pool -= pay; if (l.bal < 0.5) { l.bal = 0; l.closed = true; } });
    }
    return { months, interest, capped: months >= 600 };
  }
  function whatIf(S, today, opt) {
    const avoid = avgComplete(S, today, 3, m => m.tiers.avoidable), flex = avgComplete(S, today, 3, m => m.tiers.flexible);
    const freed = avoid * clamp(num(opt.cutAvoidable), 0, 100) / 100 + flex * clamp(num(opt.cutFlexible), 0, 100) / 100 + Math.max(0, num(opt.extra));
    const loans = E.loanStates(S, today).filter(l => l.active && !l.stuck);
    const base = payoffSim(loans, 0), alt = payoffSim(loans, freed), cur = monthOf(today);
    return { avoidAvg: avoid, flexAvg: flex, freed, annual: freed * 12, base, alt, monthsSaved: Math.max(0, base.months - alt.months), interestSaved: Math.max(0, base.interest - alt.interest),
      baseFree: base.months ? addMonths(cur, base.months) : null, altFree: alt.months ? addMonths(cur, alt.months) : null, hasLoans: loans.length > 0 };
  }

  /* ---------- "what will this do?" for a transaction that has not been saved yet ---------- */
  function impact(S, tx, today) {
    const S2 = { ...S, tx: S.tx.concat([{ ...tx, id: '__preview', amount: num(tx.amount) }]) };
    const mk = monthOf(tx.date || today), res = { rows: [] };
    const k = txType(tx);
    const b1 = E.balances(S), b2 = E.balances(S2);
    if (tx.account && tx.account in b1) res.rows.push({ label: tx.account + ' balance', from: b1[tx.account], to: b2[tx.account], fmt: 'inr' });
    if (k === 'transfer' && tx.toAccount && tx.toAccount in b1) res.rows.push({ label: tx.toAccount + ' balance', from: b1[tx.toAccount], to: b2[tx.toAccount], fmt: 'inr' });
    if (k === 'expense' && tx.category) {
      const m1 = monthModel(S, mk, today), m2 = monthModel(S2, mk, today), r1 = m1.rows.find(r => norm(r.category) === norm(tx.category)), r2 = m2.rows.find(r => norm(r.category) === norm(tx.category));
      if (r2 && r2.hasBudget) { res.rows.push({ label: tx.category + ' left in plan', from: r1 ? r1.left : r2.planned, to: r2.left, fmt: 'inr' }); res.over = r2.left < 0; }
      res.tier = tierOf(S, tx.category, mk, tx.subcategory);
      if (mk === monthOf(today)) { const s1 = safeToSpend(S, today), s2 = safeToSpend(S2, today); if (!s1.none) res.rows.push({ label: 'Safe to spend today', from: s1.left, to: s2.left, fmt: 'inr' }); res.safe = s2; }
    }
    if (k === 'income' && mk === monthOf(today)) { const s1 = safeToSpend(S, today), s2 = safeToSpend(S2, today); res.rows.push({ label: 'Safe to spend today', from: s1.left, to: s2.left, fmt: 'inr' }); }
    return res;
  }

  /* ---------- due items for the next N days ---------- */
  function dueSoon(S, today, days) {
    const horizon = addDays(today, days || 7), items = [];
    upcoming(S, today, monthOf(today)).concat(monthOf(horizon) !== monthOf(today) ? upcoming(S, today, monthOf(horizon)).filter(u => u.date > monthEnd(monthOf(today))) : []).forEach(u => {
      if (u.kind === 'income') return; if (diffDays(u.date, today) > (days || 7) || diffDays(today, u.date) > 90) return;
      items.push({ ...u, days: diffDays(u.date, today) });
    });
    return items.sort((a, b) => a.days - b.days);
  }

  /* ---------- budget editing (mutators on the state object; the store persists) ---------- */
  function ensureMonth(S, mk) {
    if (Array.isArray(S.budgets[mk]) && S.budgets[mk].length) return S.budgets[mk];
    S.budgets[mk] = budgetRows(S, mk).map(r => ({ ...r })); return S.budgets[mk];
  }
  function setBudget(S, mk, row) {
    const rows = ensureMonth(S, mk), key = norm(row.category), i = rows.findIndex(r => norm(r.category) === key);
    const next = { category: row.category, requiredAmount: num(row.requiredAmount), plannedAmount: Math.max(num(row.plannedAmount), num(row.requiredAmount)), nature: row.nature || (i >= 0 ? rows[i].nature : ''), _userEdited: true };
    if (i >= 0) rows[i] = { ...rows[i], ...next }; else rows.push(next);
    if (next.nature) S.behaviours[key] = next.nature;
    Object.keys(S.budgets).filter(k => k > mk).forEach(k => { const r2 = S.budgets[k].find(r => norm(r.category) === key); if (r2 && !r2._userEdited) { r2.requiredAmount = next.requiredAmount; r2.plannedAmount = next.plannedAmount; r2.nature = next.nature; } else if (!r2) S.budgets[k].push({ ...next, _userEdited: false }); });
  }
  function deleteBudget(S, mk, category) { const rows = ensureMonth(S, mk); S.budgets[mk] = rows.filter(r => norm(r.category) !== norm(category)); }

  /* ---------- goals ---------- */
  function goalsView(S, today) {
    const savingTx = S.tx.filter(t => txType(t) === 'expense' && /saving/i.test(norm(t.category)));
    const gs = S.goals.map(g => {
      const key = norm(g.name), fromTx = key.length >= 3 ? sum(savingTx.filter(t => { const n = norm(t.note); return n && (n.includes(key) || (n.length >= 3 && key.includes(n))); }), t => t.amount) : 0;
      const saved = num(g.manualSavedAmount != null ? g.manualSavedAmount : g.saved) + fromTx, target = num(g.target), gap = Math.max(0, target - saved);
      const days = g.targetDate ? diffDays(g.targetDate, today) : null, needMo = days !== null && days > 0 ? gap / Math.max(1, days / 30.4375) : null, contrib = num(g.monthlyContribution);
      let status = 'On track';
      if (saved >= target && target > 0) status = 'Achieved'; else if (g.paused) status = 'Paused'; else if (days === null) status = 'Set a target date';
      else if (days <= 0) status = 'Overdue'; else if (needMo > contrib * 1.25 + 0.5) status = 'At risk'; else if (days < 30) status = 'Due soon';
      const eta = contrib > 0 ? Math.ceil(gap / contrib) : null;
      return { g, saved, fromTx, target, gap, days, needMo, contrib, status, eta, pct: clamp(pct(saved, target), 0, 100) };
    });
    return gs;
  }
  function emergency(S, today, months) {
    const req = avgComplete(S, today, 3, m => m.tiers.loan + m.tiers.essential) || sum(budgetRows(S, monthOf(today)).filter(r => tierOf(S, r.category, monthOf(today)) === 'essential' || norm(r.category) === 'emi'), r => rowReq(r));
    const liq = E.liquid(S), need = req * (months || 6);
    return { monthlyRequired: req, liquid: liq, need, coverage: req > 0 ? liq / req : null, gap: Math.max(0, need - liq) };
  }

  /* ---------- recurring auto-detect (port of the live rules) ---------- */
  function detectRecurring(S, today, dismissed) {
    const cur = monthOf(today), from = addMonths(cur, -7), groups = {};
    const linked = new Set(S.tx.filter(t => t.recurringOccurrenceId).map(t => t.id));
    const normName = s => String(s || '').toLowerCase().replace(/jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?/g, '').replace(/[0-9]/g, '').replace(/[^a-z]/g, '');
    S.tx.filter(t => (txType(t) === 'expense' || txType(t) === 'income') && monthOf(t.date) >= from && t.amount >= 50 && !isLoanTx(t) && !linked.has(t.id)).forEach(t => {
      const label = normName(t.note || t.subcategory || t.category); if (!label) return;
      const k = [txType(t), label, norm(t.category)].join('|'); (groups[k] = groups[k] || []).push(t);
    });
    const have = S.recurring.map(r => normName(r.name) + '|' + norm(r.category));
    const out = [];
    Object.entries(groups).forEach(([k, list]) => {
      if ((dismissed || []).includes(k)) return;
      const byM = {}; list.forEach(t => (byM[monthOf(t.date)] = byM[monthOf(t.date)] || []).push(t));
      const months = Object.keys(byM).sort(); if (months.length < 2) return;
      let run = [months[months.length - 1]]; for (let i = months.length - 2; i >= 0; i--) { if (E.monthsBetween(months[i], run[0]) === 1) run.unshift(months[i]); else break; }
      if (run.length < 2 || run[run.length - 1] < addMonths(cur, -1)) return;
      if (run.some(m => byM[m].length > 2)) return;
      const amts = run.map(m => sum(byM[m], t => t.amount) / 1), lo = Math.min(...amts), hi = Math.max(...amts), spread = (hi - lo) / Math.max(hi, 1);
      const variable = spread > 0.08; if (spread > 0.35) return;
      if (amts[amts.length - 1] < amts[amts.length - 2] * 0.999 && amts.length > 2 && false) return;
      const days = run.map(m => dayOf(byM[m][0].date)).sort((a, b) => a - b), med = days[Math.floor(days.length / 2)];
      if (days.some(d => Math.abs(d - med) > 6)) return;
      const last = byM[run[run.length - 1]][0], name = last.note || last.subcategory || last.category;
      if (have.includes(normName(name) + '|' + norm(last.category))) return;
      out.push({ key: k, name, type: txType(last), amount: Math.round(amts[amts.length - 1]), variable, category: last.category, subcategory: last.subcategory, account: last.account, day: med, months: run.length, confidence: run.length >= 3 && !variable ? 'high' : 'medium', sourceIds: byM[run[run.length - 1]].map(t => t.id), lastDate: last.date });
    });
    return out.sort((a, b) => b.months - a.months || b.amount - a.amount);
  }

  /* ---------- the story: chapters that feed each other ---------- */
  function story(S, today) {
    const cur = monthOf(today), P = picture(S, cur, today), M = P.M, sp = safeToSpend(S, today), loans = E.loanStates(S, today), lt = E.loanTotals(loans), opp = opportunities(S, today), proj = projection(S, today), bal = E.liquid(S);
    const monthPct = M.dom / M.dim * 100, planTotal = M.plannedTotal || M.requiredTotal, planSpent = M.expense - M.tiers.saving, usedPct = planTotal ? planSpent / planTotal * 100 : null;
    const hist3 = monthsHistory(S, today, 3).filter(m => m.txCount > 0), incAvg = hist3.length ? sum(hist3, m => m.income) / hist3.length : 0;
    const incBase = P.expected || incAvg, emiShare = incBase ? lt.emi / incBase * 100 : 0;
    const overRows = M.rows.filter(r => r.planned > 0 && r.actual > r.planned && r.tier !== 'saving');
    const uncategorised = M.txs.filter(t => txType(t) !== 'transfer' && (!t.category || t.category === 'Uncategorised')).length, noAccount = M.txs.filter(t => !t.account).length;
    const F = Object.fromEntries(P.segs.map(s => [s.tier, s])); const pc = v => (incBase ? Math.round(v / incBase * 100) : 0);
    const dueN = dueSoon(S, today, 7);
    const ch = [];
    // 1 — what happened
    ch.push({ id: 'transactions', n: 1, kicker: 'What happened', title: 'Transactions', tone: M.net >= 0 ? 'ok' : 'watch',
      headline: M.txCount ? inr(M.income) + ' came in and ' + inr(M.expense) + ' went out across ' + M.txCount + ' entries.' : 'No entries yet this month.',
      kpis: [{ label: 'Income', value: inr(M.income), tone: 'ok' }, { label: 'Spent', value: inr(M.expense), tone: 'out' }, { label: 'Net', value: inr(M.net), tone: M.net >= 0 ? 'ok' : 'over' }],
      notes: [M.transferCount ? M.transferCount + ' transfer' + (M.transferCount > 1 ? 's' : '') + ' (' + short(M.transfers) + ') moved between your accounts and are not counted as spending.' : '', uncategorised ? uncategorised + ' entr' + (uncategorised > 1 ? 'ies have' : 'y has') + ' no category — they hide from your plan.' : '', noAccount ? noAccount + ' entr' + (noAccount > 1 ? 'ies have' : 'y has') + ' no account, so balances ignore them.' : ''].filter(Boolean),
      bridge: M.expense ? 'Of that ' + short(M.expense) + ', ' + pc0(M.tiers.loan, M.expense) + '% went to loans and ' + pc0(M.tiers.essential, M.expense) + '% to essentials. Now: is that on plan?' : 'Add a few entries and the story fills in.', cta: { label: 'Open all entries', route: '#/activity' } });
    // 2 — how is spending vs plan
    const t2 = usedPct === null ? 'mute' : usedPct > monthPct + 12 ? 'over' : usedPct > monthPct + 3 ? 'watch' : 'ok';
    ch.push({ id: 'spend', n: 2, kicker: 'Is it on plan', title: 'Spend status', tone: sp.state === 'over' || sp.state === 'overToday' ? 'over' : sp.state === 'tight' ? 'watch' : t2,
      headline: usedPct === null ? 'No plan set yet — add category budgets to see how you are tracking.' : 'You are ' + Math.round(monthPct) + '% through the month and have used ' + Math.round(usedPct) + '% of your ' + short(planTotal) + ' plan' + (overRows.length ? '; ' + overRows.length + ' categor' + (overRows.length > 1 ? 'ies are' : 'y is') + ' over.' : '.'),
      kpis: [{ label: 'Safe today', value: sp.none ? '—' : inr(Math.max(0, sp.left)), tone: sp.state === 'ok' ? 'ok' : sp.state === 'tight' ? 'watch' : 'over' }, { label: 'Plan used', value: usedPct === null ? '—' : Math.round(usedPct) + '%', tone: t2 }, { label: 'Month-end pace', value: M.pace == null ? 'needs 7 days' : short(M.pace), tone: M.pace != null && planTotal && (M.pace - (M.tiers.saving / Math.max(1, M.dom) * M.dim)) > planTotal ? 'over' : 'mute' }],
      notes: overRows.slice(0, 3).map(r => r.category + ' is ' + short(r.actual - r.planned) + ' over plan.'),
      bridge: sp.none ? '' : 'After ' + short(sp.committed) + ' still committed (EMIs, bills, essentials), ' + (sp.free >= 0 ? short(sp.free) + ' is genuinely free this month.' : 'you are ' + short(-sp.free) + ' short for the month.'), cta: { label: 'Open budget', route: '#/plan/budget' } });
    // 3 — loans
    ch.push({ id: 'loans', n: 3, kicker: 'What you owe', title: 'Loan status', tone: !lt.count ? 'mute' : emiShare > 40 ? 'watch' : lt.pending > 0 ? 'info' : 'ok',
      headline: !lt.count ? 'No active loans. Nothing is pulling on your income.' : lt.paidCount + ' of ' + lt.count + ' EMIs paid' + (lt.pending > 0 ? '; ' + short(lt.pending) + ' still due this month.' : ' — all clear this month.'),
      kpis: [{ label: 'Total owed', value: short(lt.balance), tone: 'info' }, { label: 'EMI load', value: incBase ? Math.round(emiShare) + '%' : '—', tone: emiShare > 40 ? 'over' : emiShare > 30 ? 'watch' : 'ok' }, { label: 'Debt-free', value: lt.debtFree ? E.monthLabel(lt.debtFree, true) : '—', tone: 'mute' }],
      notes: lt.count ? [lt.count ? 'Interest still to pay on current terms: ' + short(lt.interestLeft) + '.' : '', emiShare > 40 ? 'EMIs take ' + Math.round(emiShare) + '% of income — high.' : ''].filter(Boolean) : [],
      bridge: lt.count ? 'Loans take ' + pc(F.loan.total) + '% of this month\'s income. Next: where the rest of it goes.' : 'So the whole month\'s income is available for spending and saving.', cta: { label: 'Open loans', route: '#/loans' } });
    // 4 — where money goes
    ch.push({ id: 'flow', n: 4, kicker: 'Where it goes', title: 'Where your money goes', tone: P.left < 0 ? 'over' : P.left < incBase * 0.05 ? 'watch' : 'ok', flow: true,
      headline: incBase ? 'Of every ₹100' + (P.estimated ? ' you usually earn' : ' you earn this month') + ': ₹' + pc(F.loan.total) + ' loans, ₹' + pc(F.essential.total) + ' essentials, ₹' + pc(F.flexible.total + F.avoidable.total) + ' flexible & avoidable, ₹' + pc(F.saving.total) + ' savings' + (P.left >= 0 ? ', ₹' + pc(P.left) + ' left.' : ' — ₹' + Math.abs(pc(P.left)) + ' more than you earn.') : 'Record income to see how it is divided.',
      kpis: [{ label: 'Committed', value: short(F.loan.total + F.essential.total), tone: 'info' }, { label: 'Adjustable', value: short(F.flexible.total + F.avoidable.total), tone: 'watch' }, { label: 'Left', value: short(P.left), tone: P.left >= 0 ? 'ok' : 'over' }],
      notes: P.estimated ? ['Income estimated from your last 3 months until this month\'s income is recorded.'] : [],
      bridge: 'Only the flexible and avoidable slices (' + short(F.flexible.total + F.avoidable.total) + ') are really yours to change. That is where to look for savings.', cta: { label: 'See each slice', route: '#/story/flow' } });
    // 5 — where to save
    const top = opp.items.filter(o => !o.warning).slice(0, 3);
    ch.push({ id: 'save', n: 5, kicker: 'What to change', title: 'Where you can save', tone: opp.monthly > 0 ? 'info' : 'ok',
      headline: top.length ? 'There is about ' + short(opp.monthly) + ' a month (' + short(opp.annual) + ' a year) you could recover.' : 'Nothing stands out. Spending is in line with your plan and your own history.',
      kpis: [{ label: 'Per month', value: short(opp.monthly), tone: 'ok' }, { label: 'Per year', value: short(opp.annual), tone: 'ok' }, { label: 'Ideas', value: String(opp.items.length), tone: 'mute' }],
      items: top, bridge: 'Try the what-if: if you cut part of it, how much sooner are you debt-free?', cta: { label: 'Try what-if', route: '#/story/save' } });
    // 6 — where you are heading
    const gv = goalsView(S, today), emg = emergency(S, today, 6), risk = gv.filter(x => x.status === 'At risk' || x.status === 'Overdue').length;
    ch.push({ id: 'heading', n: 6, kicker: 'Where it leads', title: 'Where you are heading', tone: proj.endBalance < 0 ? 'over' : risk ? 'watch' : 'ok',
      headline: 'On current habits you end the month with about ' + inr(Math.max(proj.endBalance, 0) || proj.endBalance) + ' across accounts' + (emg.coverage != null ? ', which covers ' + emg.coverage.toFixed(1) + ' months of must-pay costs.' : '.'),
      kpis: [{ label: 'Month-end cash', value: short(proj.endBalance), tone: proj.endBalance >= 0 ? 'ok' : 'over' }, { label: 'Safety net', value: emg.coverage == null ? '—' : emg.coverage.toFixed(1) + ' mo', tone: emg.coverage != null && emg.coverage < 3 ? 'watch' : 'ok' }, { label: 'Goals', value: gv.length ? gv.filter(x => x.status === 'Achieved').length + '/' + gv.length + ' done' : 'none', tone: risk ? 'watch' : 'mute' }],
      notes: [risk ? risk + ' goal' + (risk > 1 ? 's are' : ' is') + ' at risk of missing the date.' : '', emg.coverage != null && emg.coverage < 6 ? 'Safety net target is 6 months — you are ' + short(emg.gap) + ' short.' : ''].filter(Boolean),
      bridge: 'That is the whole story: change the adjustable slice in chapter 4 and every number above moves with it.', cta: { label: 'Open goals', route: '#/plan/goals' } });
    return { chapters: ch, hero: { sp, liquid: bal, dues: dueN, month: cur, loans: lt, picture: P, projection: proj, opportunities: opp }, };
    function pc0(a, b) { return b ? Math.round(a / b * 100) : 0; }
  }

  Object.assign(E, { TIERS, TIER_LABEL, TIER_HELP, budgetRows, rowReq, rowPlan, tierOf, isLoanTx, monthModel, budgetStatus, monthsHistory, avgComplete, upcoming, picture, safeToSpend, projection, opportunities, payoffSim, whatIf, impact, dueSoon, setBudget, deleteBudget, ensureMonth, goalsView, emergency, detectRecurring, story });
  return E;
});
