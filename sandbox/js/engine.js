/* FinTrack Flow — money engine (single source of truth).
 * Pure functions: (state, today) -> numbers. No DOM, no storage. Every screen reads from here, so
 * Transactions → Spend status → Loans → Where money goes → Where to save always agree.
 * Data shapes are identical to the live FinTrack app so data imports/promotes 1:1.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FTE = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- tiny helpers ---------- */
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const pad = n => String(n).padStart(2, '0');
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
  const round2 = v => Math.round(v * 100) / 100;

  /* ---------- dates (all strings: 'YYYY-MM-DD' and 'YYYY-MM') ---------- */
  function todayKey(tz) {
    try {
      const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      return p; // en-CA => YYYY-MM-DD
    } catch (_) { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  }
  const monthOf = d => String(d || '').slice(0, 7);
  const dayOf = d => Number(String(d || '').slice(8, 10)) || 0;
  function addMonths(mk, n) { const y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1 + n; const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12; return yy + '-' + pad(mm + 1); }
  function monthsBetween(a, b) { return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7))); }
  function daysIn(mk) { return new Date(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0).getDate(); }
  const monthEnd = mk => mk + '-' + pad(daysIn(mk));
  function addDays(d, n) { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function diffDays(a, b) { return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000); }
  function dateIn(mk, day) { return mk + '-' + pad(Math.min(Math.max(1, day), daysIn(mk))); }
  function monthLabel(mk, long) { const d = new Date(mk + '-01T12:00:00Z'); return d.toLocaleDateString('en-IN', { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit', timeZone: 'UTC' }); }
  function dateLabel(d) { const x = new Date(d + 'T12:00:00Z'); return isNaN(x) ? '' : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }); }

  /* ---------- money formatting ---------- */
  const SYM = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
  let CUR = 'INR';
  function setCurrency(c) { CUR = SYM[c] ? c : 'INR'; }
  function inr(v, dec) {
    const n = num(v), neg = n < 0 ? '-' : '';
    const s = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 });
    return neg + SYM[CUR] + s;
  }
  function short(v) {
    const n = num(v), a = Math.abs(n), neg = n < 0 ? '-' : '', s = SYM[CUR];
    if (a >= 1e7) return neg + s + (a / 1e7).toFixed(a >= 1e8 ? 0 : 2).replace(/\.?0+$/, '') + 'Cr';
    if (a >= 1e5) return neg + s + (a / 1e5).toFixed(a >= 1e6 ? 1 : 2).replace(/\.?0+$/, '') + 'L';
    if (a >= 1e3) return neg + s + (a / 1e3).toFixed(a >= 1e4 ? 1 : 2).replace(/\.?0+$/, '') + 'k';
    return neg + s + Math.round(a);
  }
  const pct = (a, b) => (b > 0 ? a / b * 100 : 0);

  /* ---------- state normalisation ---------- */
  function normalize(raw) {
    raw = raw || {};
    const arr = v => (Array.isArray(v) ? v : []);
    const S = {
      accounts: arr(raw.accounts).map(a => (typeof a === 'string' ? { name: a, initialBalance: 0 } : { name: String(a.name || '').trim(), initialBalance: num(a.initialBalance) })).filter(a => a.name),
      tx: arr(raw.tx).map(t => ({ ...t, id: String(t.id), amount: num(t.amount), type: txType(t) === 'income' ? 'Income' : txType(t) === 'transfer' ? 'Transfer' : 'Expense', date: String(t.date || '').slice(0, 10), category: String(t.category || ''), subcategory: String(t.subcategory || ''), account: String(t.account || ''), toAccount: String(t.toAccount || ''), note: String(t.note || t.description || '') })).filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t.date)),
      loans: arr(raw.loans).map(r => ({ ...r, balance: num(r.balance), emi: num(r.emi), rate: num(r.rate), month: String(r.month || '').slice(0, 7), metric: String(r.metric || r.name || r.category || '') })),
      budgets: raw.budgets && typeof raw.budgets === 'object' ? raw.budgets : {},
      behaviours: raw.behaviours && typeof raw.behaviours === 'object' ? raw.behaviours : {},
      recurring: arr(raw.recurring),
      goals: arr(raw.goals),
      expenseCategories: arr(raw.expenseCategories).length ? arr(raw.expenseCategories) : ['Groceries', 'Food & Dining', 'Fuel & Transport', 'Utilities & Bills', 'Shopping', 'Health & Medical', 'Entertainment', 'Apparel & Styling', 'Education', 'EMI', 'Savings', 'Miscellaneous'],
      incomeCategories: arr(raw.incomeCategories).length ? arr(raw.incomeCategories) : ['Salary', 'Bonus', 'Freelance', 'Rental Income', 'Investment Inflow', 'Cashback'],
      subcategories: raw.subcategories && typeof raw.subcategories === 'object' ? raw.subcategories : {},
      settings: { currency: 'INR', tz: 'Asia/Kolkata', buffer: 0, theme: 'dark', ...(raw.settings || {}) },
      deletedIds: arr(raw.deletedIds),
    };
    return S;
  }
  function txType(t) {
    const v = String((t && (t.type || t.kind || t.transactionType)) || '').trim().toLowerCase();
    if (/^(income|inflow)$/.test(v)) return 'income';
    if (/^(transfer|internal transfer)$/.test(v)) return 'transfer';
    return 'expense';
  }

  /* ---------- accounts ---------- */
  function balances(S) {
    const map = {};
    S.accounts.forEach(a => { map[a.name] = a.initialBalance; });
    S.tx.forEach(t => {
      const k = txType(t);
      if (k === 'income' && t.account in map) map[t.account] += t.amount;
      else if (k === 'expense' && t.account in map) map[t.account] -= t.amount;
      else if (k === 'transfer') { if (t.account in map) map[t.account] -= t.amount; if (t.toAccount in map) map[t.toAccount] += t.amount; }
    });
    return map;
  }
  const liquid = S => sum(Object.values(balances(S)));

  /* ---------- loans (port of the live app's ftLoanStates; same rules, same numbers) ---------- */
  const loanKey = r => String((r && (r.metric || r.name || r.category)) || '').trim().toLowerCase();
  function calcMonthsLeft(bal, emi, rate) {
    if (bal < 1) return 0;
    if (emi <= 0) return null;
    const r = rate / 1200;
    if (r === 0) return Math.ceil(bal / emi - 1e-9);
    if (emi <= bal * r) return null;
    return Math.max(1, Math.ceil(-Math.log(1 - bal * r / emi) / Math.log(1 + r) - 1e-9));
  }
  function loanSchedule(bal, emi, rate) {
    const r = rate / 1200; let b = bal, interest = 0, total = 0, n = 0;
    if (b < 1) return { interest: 0, total: 0, months: 0 };
    if (emi <= b * r) return null;
    while (b >= 0.5 && n < 720) { const i = b * r, pay = Math.min(emi, b + i); interest += i; total += pay; b = b + i - pay; n++; }
    return { interest, total, months: n };
  }
  function loanStates(S, today) {
    const cur = monthOf(today), todayDay = dayOf(today), groups = {};
    S.loans.forEach(r => { const k = loanKey(r); if (!k) return; (groups[k] = groups[k] || []).push(r); });
    const out = [];
    Object.keys(groups).forEach(key => {
      const recs = groups[key].slice().sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : num(a.id) - num(b.id)));
      let R = null; recs.forEach(r => { if (r.month <= cur) R = r; }); if (!R) R = recs[0];
      const elapsed = Math.max(0, monthsBetween(R.month, cur)), r = R.rate / 1200;
      let bal = R.balance; for (let i = 0; i < elapsed; i++) bal = Math.max(0, bal * (1 + r) - R.emi);
      const startBal = bal, active = startBal >= 1;
      const emiDue = active ? Math.min(R.emi, startBal * (1 + r)) : 0;
      const ack = R.month === cur ? num(R.paidAck) : 0;
      const paidTx = S.tx.filter(t => txType(t) === 'expense' && t.emiLoanKey === key && t.emiMonth === cur);
      const paidRaw = sum(paidTx, t => t.amount);
      const autoPaid = !!(active && R.autoPay && R.dueDay && todayDay >= num(R.dueDay) && paidRaw < emiDue - 0.005);
      const paid = autoPaid ? emiDue : paidRaw;
      const applied = Math.max(0, (autoPaid ? paid : paidRaw) - ack);
      const paidFull = active && paid >= emiDue - 0.005;
      let balanceNow = startBal;
      if (paidFull) balanceNow = Math.max(0, startBal * (1 + r) - Math.max(applied, autoPaid ? emiDue : 0));
      else if (applied > 0) balanceNow = Math.max(0, startBal - Math.max(0, applied - startBal * r * (applied / Math.max(emiDue, 1))));
      const pending = active ? Math.max(0, emiDue - paid) : 0;
      const monthsLeft = active ? (paidFull ? calcMonthsLeft(balanceNow, R.emi, R.rate) : calcMonthsLeft(startBal, R.emi, R.rate)) : 0;
      const stuck = active && monthsLeft === null;
      const lastEmiMonth = active && monthsLeft !== null ? addMonths(cur, paidFull ? monthsLeft : monthsLeft - 1) : null;
      const sched = active ? loanSchedule(paidFull ? balanceNow : startBal, R.emi, R.rate) : { interest: 0, total: 0, months: 0 };
      const peak = Math.max(...recs.map(x => x.balance), startBal, 1);
      const status = !active ? 'closed' : paidFull ? 'paid' : paid > 0.005 ? 'partial' : stuck ? 'stuck' : 'pending';
      out.push({
        key, name: R.metric || R.category || key, category: R.category || '', rate: R.rate, emi: R.emi, dueDay: num(R.dueDay), autoPay: !!R.autoPay, priority: R.priority || 'Normal',
        startBal, balanceNow, active, emiDue, paid, applied, autoPaid, paidFull, pending, monthsLeft, stuck, lastEmiMonth,
        interestLeft: sched ? sched.interest : null, totalLeft: sched ? sched.total : null, peak, progress: clamp((1 - balanceNow / peak) * 100, 0, 100), status,
        closedThisMonth: active && balanceNow < 1, latestId: R.id, month: R.month, paidTx,
      });
    });
    return out.sort((a, b) => (a.active === b.active ? b.balanceNow - a.balanceNow : a.active ? -1 : 1));
  }
  function loanTotals(L) {
    const act = L.filter(x => x.active && x.balanceNow >= 1 || x.active && !x.paidFull);
    const bal = sum(act, x => x.balanceNow), emi = sum(act, x => x.emi);
    const months = act.map(x => x.lastEmiMonth).filter(Boolean).sort();
    return {
      count: act.length, balance: bal, emi, emiDue: sum(act, x => x.emiDue), paid: sum(act, x => Math.min(x.paid, x.emiDue)), pending: sum(act, x => x.pending),
      interestLeft: sum(act, x => x.interestLeft || 0), paidCount: act.filter(x => x.paidFull).length, pendingCount: act.filter(x => !x.paidFull).length,
      debtFree: months.length ? months[months.length - 1] : null, avgRate: bal > 0 ? sum(act, x => x.balanceNow * x.rate) / bal : 0,
    };
  }
  function emiCategoryFor(S, loan) { return 'EMI'; }

  /* Record an EMI payment as a normal transaction (same shape as the live app). */
  function emiPaymentTx(S, today, loanKeyStr, amount, account, mode) {
    const L = loanStates(S, today).find(x => x.key === loanKeyStr); if (!L) return null;
    return {
      id: 'ftemi_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6), type: 'Expense', date: today, amount: round2(amount), category: 'EMI',
      subcategory: L.category || '', account: account || '', toAccount: '', note: L.name, emiLoanKey: loanKeyStr, emiMonth: monthOf(today), emiPayment: mode === 'full' ? 'full' : 'partial',
    };
  }

  /* ---------- recurring bills / income ---------- */
  function nextDue(freq, d) {
    const f = String(freq || 'Monthly').toLowerCase();
    if (f === 'daily') return addDays(d, 1);
    if (f === 'weekly') return addDays(d, 7);
    const step = f === 'quarterly' ? 3 : f === 'annual' || f === 'yearly' ? 12 : 1;
    const mk = addMonths(monthOf(d), step), day = dayOf(d);
    return dateIn(mk, day);
  }
  const occKey = r => r.id + '@' + r.nextDate;
  function recView(S, r, today) {
    const f = String(r.frequency || 'Monthly').toLowerCase();
    const paidAmt = sum(S.tx.filter(t => t.recurringOccurrenceId === occKey(r)), t => t.amount);
    const full = paidAmt >= num(r.amount) - 0.005 && paidAmt > 0;
    let rolled = false;
    if (!paidAmt && r.lastRecordedDate && (r.paidOccurrences || []).includes(r.lastRecordedDate)) {
      if (f === 'daily' || f === 'weekly') rolled = r.nextDate > today; else rolled = monthOf(r.nextDate) > monthOf(today);
    }
    return { occ: occKey(r), date: r.nextDate, paidAmt, paid: full || rolled, rolled, partial: paidAmt > 0 && !full };
  }
  function recurringBills(S, today) {
    return S.recurring.map(r => ({ r, v: recView(S, r, today), type: String(r.type || 'expense').toLowerCase() === 'income' ? 'income' : 'expense' }));
  }
  function recordRecurring(S, id, amount, account, today) {
    const r = S.recurring.find(x => x.id === id); if (!r) return null;
    const due = r.nextDate, tx = {
      id: 'ftrec_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5), type: String(r.type).toLowerCase() === 'income' ? 'Income' : 'Expense', date: today, amount: round2(amount),
      category: r.category || '', subcategory: r.subcategory || '', account: account || r.account || '', toAccount: '', note: r.name, recurringOccurrenceId: r.id + '@' + due,
    };
    return tx;
  }
  /* after a payment tx was appended to S.tx, roll the schedule if this occurrence is fully paid */
  function settleRecurring(S, id) {
    const r = S.recurring.find(x => x.id === id); if (!r) return;
    const paid = sum(S.tx.filter(t => t.recurringOccurrenceId === occKey(r)), t => t.amount);
    if (paid >= num(r.amount) - 0.005 && paid > 0) {
      r.paidOccurrences = (r.paidOccurrences || []).concat(r.nextDate); r.lastRecordedDate = r.nextDate; r.nextDate = nextDue(r.frequency, r.nextDate);
    }
  }
  function undoRecurring(S, id) {
    const r = S.recurring.find(x => x.id === id); if (!r) return false;
    let occ = occKey(r), txs = S.tx.filter(t => t.recurringOccurrenceId === occ);
    if (!txs.length && r.lastRecordedDate) { // roll back one cycle
      occ = r.id + '@' + r.lastRecordedDate; txs = S.tx.filter(t => t.recurringOccurrenceId === occ);
      if (!txs.length) return false;
      r.nextDate = r.lastRecordedDate; r.paidOccurrences = (r.paidOccurrences || []).filter(x => x !== r.lastRecordedDate);
      const prev = r.paidOccurrences.slice().sort().pop(); r.lastRecordedDate = prev || '';
    }
    const last = txs[txs.length - 1]; S.tx = S.tx.filter(t => t.id !== last.id); S.deletedIds.push(last.id);
    return true;
  }

  return { num, pad, norm, clamp, sum, round2, todayKey, monthOf, dayOf, addMonths, monthsBetween, daysIn, monthEnd, addDays, diffDays, dateIn, monthLabel, dateLabel, setCurrency, inr, short, pct, normalize, txType, balances, liquid,
    loanKey, calcMonthsLeft, loanSchedule, loanStates, loanTotals, emiPaymentTx, nextDue, occKey, recView, recurringBills, recordRecurring, settleRecurring, undoRecurring, _internals: {} };
});
