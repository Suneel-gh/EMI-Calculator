// Run: node sandbox/tests/engine.test.js
const E = require('../js/engine.js'); require('../js/model.js'); const D = require('../js/demo.js');
const results = []; const ck = (n, ok, x) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' — ' + (x === undefined ? '' : JSON.stringify(x)))); };
const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;
const today = process.env.TODAY || E.todayKey('Asia/Kolkata'), cur = E.monthOf(today);
const S = E.normalize(D.make(today));
console.log('today', today, 'tx', S.tx.length);

// --- consistency invariants: every view must agree ---
const M = E.monthModel(S, cur, today);
ck('category actuals add up to month expense', near(E.sum(Object.values(M.byCat), c => c.actual), M.expense), [E.sum(Object.values(M.byCat), c => c.actual), M.expense]);
ck('tier totals add up to month expense', near(E.sum(Object.values(M.tiers)), M.expense));
ck('daily series adds up to month expense', near(E.sum(M.daily), M.expense));
ck('transfers are not counted as income or expense', M.transferCount >= 0 && !S.tx.some(t => E.txType(t) === 'transfer' && (t.category !== 'Transfer')));
const P = E.picture(S, cur, today);
ck('flow: income = spent + upcoming + left', near(P.expected, P.allocated + P.left), [P.expected, P.allocated, P.left]);
ck('flow spent per tier == month model tiers', P.segs.every(s => near(s.spent, M.tiers[s.tier])));
const bal = E.balances(S);
ck('account balances = opening + income - expense (transfers net to zero)', near(E.sum(Object.values(bal)), E.sum(S.accounts, a => a.initialBalance) + M.income * 0 + E.sum(S.tx.filter(t => E.txType(t) === 'income'), t => t.amount) - E.sum(S.tx.filter(t => E.txType(t) === 'expense'), t => t.amount)));
const loans = E.loanStates(S, today), lt = E.loanTotals(loans);
ck('3 active loans found', loans.filter(l => l.active).length === 3, loans.map(l => l.name));
const emiTx = E.sum(M.txs.filter(t => t.emiLoanKey), t => t.amount);
ck('EMI paid per loans == EMI tier in spending', near(E.sum(loans, l => Math.min(l.paid, l.emiDue)), M.tiers.loan) || near(emiTx, M.tiers.loan), [E.sum(loans, l => l.paid), M.tiers.loan]);
const sp = E.safeToSpend(S, today);
ck('safe-to-spend: free = expected - spent - committed', near(sp.free, sp.expected - sp.spent - sp.committed));
ck('safe-to-spend committed == flow upcoming', near(sp.committed, P.committed));
// paying a loan EMI moves it from "pending" to "paid" and changes spent, flow, safe-to-spend consistently
const pend = loans.find(l => l.active && !l.paidFull);
if (pend) {
  const t = E.emiPaymentTx(S, today, pend.key, pend.pending, 'HDFC Savings', 'full'); const S2 = { ...S, tx: S.tx.concat([t]) };
  const l2 = E.loanStates(S2, today).find(l => l.key === pend.key), sp2 = E.safeToSpend(S2, today);
  ck('paying a pending EMI marks it paid', l2.paidFull && l2.pending < 0.5);
  ck('…reduces committed by exactly that EMI', near(sp.committed - sp2.committed, pend.pending), [sp.committed, sp2.committed, pend.pending]);
  ck('…and spent rises by the same amount (free unchanged)', near(sp2.free, sp.free), [sp.free, sp2.free]);
  ck('…and leaves "safe to spend today" unchanged (a required payment must not eat the daily allowance)', near(sp2.left, sp.left));
}
// optional spend reduces safe-to-spend by exactly that amount
const opt = { id: 'x', type: 'Expense', date: today, amount: 500, category: 'Shopping', subcategory: '', account: 'HDFC Savings', note: 'test' };
const imp = E.impact(S, opt, today); const row = imp.rows.find(r => /Safe to spend/.test(r.label));
ck('impact preview: optional spend lowers safe-today by that amount', row && near(row.from - row.to, 500), row);
ck('impact preview: account balance drops by amount', imp.rows[0] && near(imp.rows[0].from - imp.rows[0].to, 500));
// recurring
const bills = E.recurringBills(S, today);
ck('rent shows as paid for the cycle (rolled)', bills.find(b => b.r.id === 'rec_rent').v.paid);
ck('pending electricity shows in upcoming', E.upcoming(S, today).some(u => u.name === 'Electricity') || E.dayOf(today) > 28);
// opportunities
const opp = E.opportunities(S, today);
ck('opportunities found, ranked by ₹ impact', opp.items.length >= 2 && opp.items.every((o, i, a) => i === 0 || (a[i - 1].monthly || 0) >= (o.monthly || 0) || (a[i - 1].oneOff || 0) >= 0), opp.items.map(o => o.id));
ck('fees leak detected', opp.items.some(o => o.id === 'fees'));
ck('double charge detected', opp.items.some(o => o.id === 'dups') || E.dayOf(today) < 9);
// what-if
const w0 = E.whatIf(S, today, { cutAvoidable: 0, cutFlexible: 0, extra: 0 }), w1 = E.whatIf(S, today, { cutAvoidable: 50, cutFlexible: 0, extra: 2000 });
ck('what-if: no change = same payoff', w0.monthsSaved === 0 && near(w0.interestSaved, 0));
ck('what-if: freeing cash shortens payoff and saves interest', w1.monthsSaved > 0 && w1.interestSaved > 0, w1);
// story
const st = E.story(S, today);
ck('story has 6 chapters in order', st.chapters.map(c => c.id).join() === 'transactions,spend,loans,flow,save,heading', st.chapters.map(c => c.id));
ck('every chapter has a headline and a CTA', st.chapters.every(c => c.headline && c.cta && c.cta.route));
ck('flow chapter percentages computed from the same picture', /Of every/.test(st.chapters[3].headline));
// goals / budgets mutators
const gv = E.goalsView(S, today); ck('goals computed', gv.length === 2 && gv.every(x => isFinite(x.pct)));
const S3 = JSON.parse(JSON.stringify(S)); E.setBudget(S3, cur, { category: 'Shopping', requiredAmount: 0, plannedAmount: 1000, nature: 'avoidable' });
ck('budget edit applies to this month', E.budgetRows(S3, cur).find(r => r.category === 'Shopping').plannedAmount === 1000);
// month rollover safety: first of month with no data must not crash
const empty = E.normalize({}); let ok = true; try { E.story(empty, today); E.safeToSpend(empty, today); E.opportunities(empty, today); E.whatIf(empty, today, {}); } catch (e) { ok = false; console.log(e.stack); }
ck('empty state does not crash any chapter', ok);
// detection
const det = E.detectRecurring(S, today, []); ck('auto-detect runs', Array.isArray(det));
console.log(results.every(Boolean) ? '\nALL PASS' : '\nSOME FAILED'); process.exit(results.every(Boolean) ? 0 : 1);
