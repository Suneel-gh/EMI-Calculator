/* FinTrack Flow — Loans (chapter 3): pending first, paid below; pay/undo, add/edit/close, payoff planner. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, chip, meter, ribbon, field, opts, sheet, toast } = FT2;
  const S = () => store.state;

  function sim(loans, extra, order) {
    const L = loans.map(l => ({ bal: l.balanceNow, emi: l.emi, rate: l.rate, name: l.name })).filter(l => l.bal >= 1);
    let months = 0, interest = 0, pool = 0; const closedAt = {};
    while (L.some(l => l.bal >= 0.5) && months < 600) {
      months++;
      L.forEach(l => { if (l.bal > 0) { const i = l.bal * l.rate / 1200; l.bal += i; interest += i; } });
      pool = extra; L.forEach(l => { if (l.bal > 0) { const p = Math.min(l.emi, l.bal); l.bal -= p; pool += l.emi - p; } else pool += l.emi; });
      L.filter(l => l.bal > 0.5).sort((a, b) => order === 'snowball' ? a.bal - b.bal : b.rate - a.rate).forEach(l => { const p = Math.min(pool, l.bal); l.bal -= p; pool -= p; });
      L.forEach(l => { if (l.bal < 0.5 && !(l.name in closedAt)) { l.bal = 0; closedAt[l.name] = months; } });
    }
    return { months, interest, closedAt };
  }

  FT2.views.loans = function () {
    if (store.isEmpty()) return FT2.welcome();
    const st = S(), today = FT2.today(), loans = E.loanStates(st, today), act = loans.filter(l => l.active), lt = E.loanTotals(loans), closed = loans.filter(l => !l.active);
    const sp = E.safeToSpend(st, today), P = sp.picture, inc = P.expected || 0;
    const pend = act.filter(l => !l.paidFull), paid = act.filter(l => l.paidFull);
    let h = ribbon('loans') + '<h1 class="mid" style="margin-bottom:4px">Loan status</h1><p class="sub" style="margin-bottom:12px">' + (lt.count ? lt.paidCount + ' of ' + lt.count + ' EMIs paid' + (lt.pending > 0 ? ' · ' + esc(E.short(lt.pending)) + ' still due this month' : ' · all clear this month') : 'No active loans.') + '</p>';
    if (lt.count) h += '<div class="card"><div class="kpis" style="margin:0"><div class="kpi"><small>Total owed</small><b class="amt">' + esc(E.short(lt.balance)) + '</b></div><div class="kpi"><small>EMIs / month</small><b class="amt">' + esc(E.short(lt.emi)) + '</b></div><div class="kpi"><small>Debt-free</small><b>' + (lt.debtFree ? esc(E.monthLabel(lt.debtFree)) : '—') + '</b></div></div>' +
      '<div class="row sb" style="margin-top:12px"><span class="sub">Interest still to pay</span><b class="amt watch">' + esc(E.short(lt.interestLeft)) + '</b></div>' + (inc ? '<div class="row sb" style="margin-top:6px"><span class="sub">EMIs as share of income</span><b class="' + (lt.emi / inc > 0.4 ? 'over' : lt.emi / inc > 0.3 ? 'watch' : 'ok') + '">' + Math.round(lt.emi / inc * 100) + '%</b></div>' : '') + '</div>';
    const card = l => {
      const tone = l.status === 'paid' ? 'ok' : l.status === 'partial' ? 'watch' : l.stuck ? 'over' : 'info';
      return '<div class="card"><div class="row sb"><div><div class="t" style="font-weight:700;font-size:16px">' + esc(l.name) + '</div><div class="sub">' + esc(l.category || 'Loan') + ' · ' + l.rate + '% · due day ' + (l.dueDay || '—') + (l.autoPay ? ' · auto-pay' : '') + '</div></div>' + chip(l.status === 'paid' ? 'Paid this month' : l.status === 'partial' ? 'Part-paid' : l.stuck ? 'EMI below interest' : 'Pending', tone) + '</div>' +
        '<div class="row sb" style="margin-top:12px"><div><div class="mute">Balance</div><b class="amt" style="font-size:20px">' + esc(E.inr(l.balanceNow)) + '</b></div><div style="text-align:right"><div class="mute">EMI</div><b class="amt">' + esc(E.inr(l.emi)) + '</b></div></div>' +
        '<div style="margin:10px 0 6px">' + meter(l.progress, { color: 'var(--c-loan)' }) + '</div><div class="row sb mute"><span>' + Math.round(l.progress) + '% repaid</span><span>' + (l.monthsLeft != null ? l.monthsLeft + ' months left' + (l.lastEmiMonth ? ' · ' + esc(E.monthLabel(l.lastEmiMonth)) : '') : 'never clears at this EMI') + '</span></div>' +
        (l.pending > 0 ? '<div class="row sb" style="margin-top:8px"><span class="sub">Still due</span><b class="amt over">' + esc(E.inr(l.pending)) + '</b></div>' : '') +
        '<div class="row" style="gap:8px;margin-top:12px">' + (l.pending > 0 ? '<button class="btn sm pri" data-act="payEmi" data-key="' + esc(l.key) + '">Pay EMI</button>' : '') + (l.paidTx.length ? '<button class="btn sm" data-act="undoEmi" data-key="' + esc(l.key) + '">' + icon('undo', 14) + ' Undo payment</button>' : '') + '<button class="btn sm" data-act="editLoan" data-key="' + esc(l.key) + '">Edit</button></div></div>';
    };
    if (pend.length) h += '<div class="sec"><h2>Pending</h2><span class="mute">' + pend.length + '</span></div>' + pend.map(card).join('');
    if (paid.length) h += '<div class="sec"><h2>Paid this month</h2><span class="mute">' + paid.length + '</span></div>' + paid.map(card).join('');
    if (!act.length) h += '<div class="card empty"><div class="mid">Debt-free</div>Add a loan if you have one and it will feed the whole story.</div>';
    h += '<button class="btn block" data-act="editLoan" data-key="">' + icon('plus', 16) + ' Add a loan</button>';
    if (closed.length) h += '<p class="mute" style="text-align:center;margin-top:10px">' + closed.length + ' closed loan' + (closed.length > 1 ? 's' : '') + ' hidden</p>';
    // payoff planner
    const live = act.filter(l => !l.stuck && l.balanceNow >= 1);
    if (live.length) {
      const extra = E.num(A.extra || 0), base = sim(live, 0, A.strategy), plan = sim(live, extra, A.strategy), other = sim(live, extra, A.strategy === 'avalanche' ? 'snowball' : 'avalanche');
      h += '<div class="sec"><h2>Payoff planner</h2></div><div class="card"><div class="seg"><button class="' + (A.strategy === 'avalanche' ? 'on' : '') + '" data-act="strategy" data-v="avalanche">Highest rate first</button><button class="' + (A.strategy === 'snowball' ? 'on' : '') + '" data-act="strategy" data-v="snowball">Smallest balance first</button></div>' +
        field('Extra per month towards loans', '<input inputmode="decimal" value="' + (extra || '') + '" placeholder="0" data-change="extraPay">') +
        '<div id="planBox">' + planHtml(base, plan, other) + '</div><p class="mute" style="margin-top:8px">Edit extra above, or use "What if I cut back?" in Where you can save to fund it from your own spending.</p></div>';
    }
    h += '<a class="btn pri block" style="margin-top:14px" href="#/story/flow">Next: where your money goes ' + icon('chevR', 16) + '</a>';
    return h;
  };
  function planHtml(base, plan, other) {
    const now = FT2.curMonth(), saved = base.interest - plan.interest, early = base.months - plan.months;
    return '<div class="kpis" style="margin:0"><div class="kpi"><small>Debt-free</small><b>' + esc(E.monthLabel(E.addMonths(now, plan.months))) + '</b></div><div class="kpi"><small>Sooner by</small><b class="ok">' + early + ' mo</b></div><div class="kpi"><small>Interest saved</small><b class="amt ok">' + esc(E.short(Math.max(0, saved))) + '</b></div></div>' +
      '<p class="sub" style="margin-top:10px">Without extra: ' + esc(E.monthLabel(E.addMonths(now, base.months))) + ', interest ' + esc(E.short(base.interest)) + '. ' + (Math.abs(other.interest - plan.interest) > 500 ? 'The other order would cost ' + esc(E.short(Math.abs(other.interest - plan.interest))) + (other.interest > plan.interest ? ' more.' : ' less.') : 'Both orders cost about the same.') + '</p>';
  }
  acts.strategy = el => { A.strategy = el.dataset.v; FT2.render(true); };
  acts.extraPay = el => { A.extra = E.num(el.value); FT2.render(true); };
  acts.undoEmi = el => {
    const L = E.loanStates(S(), FT2.today()).find(x => x.key === el.dataset.key); if (!L || !L.paidTx.length) return; const last = L.paidTx[L.paidTx.length - 1];
    store.commit(s => { s.tx = s.tx.filter(t => t.id !== last.id); s.deletedIds.push(last.id); }, 'undo emi'); toast('Payment removed', { undo: true }); FT2.render(true);
  };
  acts.editLoan = el => {
    const key = el.dataset.key, st = S(), L = key ? E.loanStates(st, FT2.today()).find(x => x.key === key) : null;
    sheet.open('<h2>' + (L ? 'Edit ' + esc(L.name) : 'Add a loan') + '</h2><form data-submit="saveLoan" data-key="' + esc(key) + '">' +
      field('Name', '<input name="name" value="' + esc(L ? L.name : '') + '" placeholder="Home Loan" autofocus' + (L ? ' readonly' : '') + '>') +
      '<div class="two">' + field('Balance owed', '<input name="balance" inputmode="decimal" value="' + (L ? Math.round(L.startBal) : '') + '">', L ? 'At the start of this month' : '') + field('EMI', '<input name="emi" inputmode="decimal" value="' + (L ? L.emi : '') + '">') + '</div>' +
      '<div class="two">' + field('Interest rate % p.a.', '<input name="rate" inputmode="decimal" value="' + (L ? L.rate : '') + '">') + field('Due day (1–31)', '<input name="dueDay" inputmode="numeric" value="' + (L && L.dueDay ? L.dueDay : '') + '">') + '</div>' +
      field('Type', '<select name="category">' + opts(['Home Loan', 'Car Loan', 'Personal Loan', 'Education Loan', 'Credit Card', 'Other'], L ? L.category : 'Personal Loan') + '</select>') +
      '<label class="row" style="margin-bottom:14px"><input type="checkbox" name="autoPay" style="width:20px;min-height:20px"' + (L && L.autoPay ? ' checked' : '') + '> <span class="sub">Auto-debited on the due day</span></label>' +
      '<div class="row" style="gap:8px">' + (L ? '<button type="button" class="btn dng" data-act="closeLoan" data-key="' + esc(key) + '">Close loan</button>' : '') + '<button class="btn pri grow" type="submit">Save</button></div></form>', { title: 'Loan' });
  };
  acts.saveLoan = f => {
    const e = f.elements, key = f.dataset.key, name = e.name.value.trim(), cur = FT2.curMonth(); if (!name || !(E.num(e.emi.value) > 0)) return toast('Name and EMI are required', { error: true });
    const k = key || E.loanKey({ metric: name });
    store.commit(s => {
      const rec = { metric: name, category: e.category.value, balance: E.num(e.balance.value), emi: E.num(e.emi.value), rate: E.num(e.rate.value), dueDay: E.num(e.dueDay.value), autoPay: e.autoPay.checked, priority: 'Normal', month: cur, paidAck: 0 };
      const i = s.loans.findIndex(r => E.loanKey(r) === k && r.month === cur);
      if (i >= 0) s.loans[i] = { ...s.loans[i], ...rec }; else s.loans.push({ id: 'ln_' + Date.now().toString(36), monthsLeft: null, ...rec });
    }, 'loan');
    sheet.close(); toast('Loan saved', { undo: true }); FT2.render(true);
  };
  acts.closeLoan = el => {
    const key = el.dataset.key, cur = FT2.curMonth();
    store.commit(s => { const rows = s.loans.filter(r => E.loanKey(r) === key).sort((a, b) => (a.month < b.month ? 1 : -1)), top = rows[0]; if (!top) return; const i = s.loans.findIndex(r => E.loanKey(r) === key && r.month === cur); if (i >= 0) s.loans[i].balance = 0; else s.loans.push({ ...top, id: 'ln_' + Date.now().toString(36), month: cur, balance: 0, paidAck: 0 }); }, 'close loan');
    sheet.close(); toast('Loan closed', { undo: true }); FT2.render(true);
  };
})(typeof self !== 'undefined' ? self : this);
