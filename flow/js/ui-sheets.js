/* FinTrack Flow — sheets: add/edit entry (with live impact preview), pay EMI, pay recurring bill, picker helpers. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, { $, esc, icon, sheet, toast, field, opts, acts } = Object.assign({}, FT2, { acts: FT2.acts });
  const S = () => store.state;
  let draft = null;

  const catsFor = type => (type === 'Income' ? S().incomeCategories : S().expenseCategories);
  const accNames = () => S().accounts.map(a => a.name);

  function impactHtml() {
    if (!draft || E.num(draft.amount) <= 0) return '<div class="impact"><div class="ih">Impact</div><div class="mute">Enter an amount to see what it changes.</div></div>';
    const today = FT2.today(), im = E.impact(S(), { ...draft, date: draft.date || today }, today);
    if (!im.rows.length) return '<div class="impact"><div class="ih">Impact</div><div class="mute">Pick an account and category to see the effect.</div></div>';
    const bad = im.over || (im.safe && (im.safe.state === 'over' || im.safe.state === 'overToday'));
    return '<div class="impact' + (bad ? ' bad' : '') + '"><div class="ih">What this changes' + (im.tier ? ' · ' + esc(E.TIER_LABEL[im.tier]) : '') + '</div>' +
      im.rows.map(r => '<div class="ir"><span>' + esc(r.label) + '</span><b class="amt">' + esc(E.inr(r.from)) + ' → <span class="' + (r.to < 0 ? 'over' : '') + '">' + esc(E.inr(r.to)) + '</span></b></div>').join('') +
      (im.over ? '<div class="over" style="margin-top:4px">Over the plan for this category.</div>' : '') +
      (im.safe && (im.safe.state === 'over' || im.safe.state === 'overToday') ? '<div class="over" style="margin-top:4px">This pushes you past what is safe to spend.</div>' : '') + '</div>';
  }
  function txForm(editId) {
    const d = draft, type = d.type, cats = catsFor(type), accs = accNames(), subs = (S().subcategories[d.category] || []);
    return '<h2>' + (editId ? 'Edit entry' : 'Add entry') + '</h2><form data-submit="saveTx" autocomplete="off">' +
      '<div class="seg" role="tablist">' + ['Expense', 'Income', 'Transfer'].map(t => '<button type="button" class="' + (t === type ? 'on' : '') + '" data-act="txType" data-v="' + t + '">' + t + '</button>').join('') + '</div>' +
      field('Amount', '<input class="amountin" name="amount" inputmode="decimal" placeholder="0" value="' + esc(d.amount || '') + '" data-input="txField" autofocus>') +
      (type === 'Transfer' ? '<div class="two">' + field('From', '<select name="account" data-change="txField">' + opts(['', ...accs], d.account) + '</select>') + field('To', '<select name="toAccount" data-change="txField">' + opts(['', ...accs], d.toAccount) + '</select>') + '</div>' :
        '<div class="two">' + field('Category', '<select name="category" data-change="txCat">' + opts(['', ...cats], d.category) + '</select>') + field('Account', '<select name="account" data-change="txField">' + opts(['', ...accs], d.account) + '</select>') + '</div>' +
        (subs.length ? field('Subcategory', '<select name="subcategory" data-change="txField">' + opts(['', ...subs], d.subcategory) + '</select>') : '')) +
      '<div class="two">' + field('Date', '<input type="date" name="date" value="' + esc(d.date) + '" data-change="txField">') + field('Note', '<input name="note" value="' + esc(d.note || '') + '" placeholder="Optional" data-input="txField">') + '</div>' +
      '<div id="impactBox">' + (type === 'Transfer' ? '' : impactHtml()) + '</div>' +
      '<div class="row" style="gap:8px">' + (editId ? '<button type="button" class="btn dng" data-act="delTx" data-id="' + esc(editId) + '">' + icon('trash', 16) + ' Delete</button>' : '') + '<button class="btn pri grow" type="submit">' + (editId ? 'Save changes' : 'Save') + '</button></div>' +
      (editId && type === 'Expense' && !d.recurringOccurrenceId ? '<button type="button" class="btn block" style="margin-top:8px" data-act="mkRecurring" data-id="' + esc(editId) + '">' + icon('repeat', 16) + ' Repeat this every month</button>' : '') + '</form>';
  }
  FT2.openTx = function (pre, editId) {
    const today = FT2.today(), s = S();
    draft = { type: 'Expense', amount: '', category: '', subcategory: '', account: (s.accounts[0] || {}).name || '', toAccount: '', date: today, note: '', ...(pre || {}) };
    if (draft.amount) draft.amount = String(draft.amount);
    draft._edit = editId || null;
    sheet.open(txForm(editId), { title: 'Entry', tall: true });
  };
  function readForm(f) {
    const g = n => (f.elements[n] ? f.elements[n].value : '');
    ['amount', 'category', 'subcategory', 'account', 'toAccount', 'date', 'note'].forEach(n => { if (f.elements[n]) draft[n] = g(n); });
  }
  function refreshImpact(f) { readForm(f); const b = $('#impactBox'); if (b && draft.type !== 'Transfer') b.innerHTML = impactHtml(); }
  acts.addTx = el => FT2.openTx(el && el.dataset && el.dataset.type ? { type: el.dataset.type, category: el.dataset.category || '', account: el.dataset.account || undefined, note: el.dataset.note || '', amount: el.dataset.amount || '' } : null);
  acts.txType = el => { readForm(el.closest('form')); draft.type = el.dataset.v; if (draft.type === 'Income' && !catsFor('Income').includes(draft.category)) draft.category = ''; if (draft.type === 'Expense' && !catsFor('Expense').includes(draft.category)) draft.category = ''; sheet.open(txForm(draft._edit), { tall: true }); };
  acts.txField = el => refreshImpact(el.closest('form'));
  acts.txCat = el => { const f = el.closest('form'); readForm(f); draft.subcategory = ''; sheet.open(txForm(draft._edit), { tall: true }); };
  acts.saveTx = f => {
    readForm(f); const amount = E.num(String(draft.amount).replace(/,/g, '')), type = draft.type;
    if (!(amount > 0)) return toast('Enter an amount greater than zero', { error: true });
    if (type === 'Transfer') { if (!draft.account || !draft.toAccount || draft.account === draft.toAccount) return toast('Pick two different accounts', { error: true }); }
    else if (!draft.category) return toast('Pick a category', { error: true });
    const t = { type, amount, date: draft.date || FT2.today(), category: type === 'Transfer' ? '' : draft.category, subcategory: draft.subcategory || '', account: draft.account || '', toAccount: type === 'Transfer' ? draft.toAccount : '', note: (draft.note || '').trim() };
    const editId = draft._edit;
    store.commit(s => {
      if (editId) { const i = s.tx.findIndex(x => x.id === editId); if (i >= 0) s.tx[i] = { ...s.tx[i], ...t }; }
      else s.tx.push({ ...t, id: 'ft2_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) });
    }, editId ? 'edit entry' : 'add entry');
    sheet.close(); toast(editId ? 'Entry updated' : 'Saved', { undo: true }); FT2.render(true);
  };
  acts.delTx = el => { const id = el.dataset.id; store.commit(s => { s.tx = s.tx.filter(x => x.id !== id); s.deletedIds.push(id); }, 'delete entry'); sheet.close(); toast('Entry deleted', { undo: true }); FT2.render(true); };
  acts.editTx = el => { const t = S().tx.find(x => x.id === el.dataset.id); if (t) FT2.openTx({ type: t.type, amount: t.amount, category: t.category, subcategory: t.subcategory, account: t.account, toAccount: t.toAccount, date: t.date, note: t.note, recurringOccurrenceId: t.recurringOccurrenceId }, t.id); };
  acts.mkRecurring = el => {
    const t = S().tx.find(x => x.id === el.dataset.id); if (!t) return;
    store.commit(s => { s.recurring.push({ id: 'rec_' + Date.now().toString(36), name: t.note || t.subcategory || t.category, type: 'expense', amount: t.amount, frequency: 'Monthly', nextDate: E.nextDue('Monthly', t.date), category: t.category, subcategory: t.subcategory, account: t.account, variable: false, paidOccurrences: [t.date], lastRecordedDate: t.date }); }, 'make recurring');
    sheet.close(); toast('Now repeats monthly — see Plan → Recurring', { undo: true }); FT2.render(true);
  };

  /* ---------- pay an EMI ---------- */
  FT2.openPayEmi = function (key) {
    const L = E.loanStates(S(), FT2.today()).find(x => x.key === key); if (!L) return;
    const accs = accNames();
    sheet.open('<h2>Pay ' + esc(L.name) + ' EMI</h2><form data-submit="saveEmi" data-key="' + esc(key) + '">' +
      '<p class="sub" style="margin-bottom:12px">Still due this month: <b class="amt">' + esc(E.inr(L.pending)) + '</b>. Part-payments are fine.</p>' +
      field('Amount', '<input class="amountin" name="amount" inputmode="decimal" value="' + Math.round(L.pending) + '" autofocus>') +
      field('Paid from', '<select name="account">' + opts(accs, accs[0]) + '</select>') +
      '<button class="btn pri block" type="submit">Record payment</button></form>', { title: 'Pay EMI' });
  };
  acts.payEmi = el => FT2.openPayEmi(el.dataset.key);
  acts.saveEmi = f => {
    const key = f.dataset.key, amount = E.num(f.elements.amount.value), L = E.loanStates(S(), FT2.today()).find(x => x.key === key);
    if (!L || !(amount > 0)) return toast('Enter an amount', { error: true });
    const mode = amount >= L.pending - 0.005 ? 'full' : 'partial';
    store.commit(s => { const t = E.emiPaymentTx(s, FT2.today(), key, amount, f.elements.account.value, mode); if (t) s.tx.push(t); }, 'pay emi');
    sheet.close(); toast(L.name + ' EMI recorded', { undo: true }); FT2.render(true);
  };

  /* ---------- record a recurring bill ---------- */
  acts.payRec = el => {
    const r = S().recurring.find(x => x.id === el.dataset.id); if (!r) return;
    const v = E.recView(S(), r, FT2.today()), remaining = Math.max(0, E.num(r.amount) - v.paidAmt), accs = accNames();
    sheet.open('<h2>' + (String(r.type).toLowerCase() === 'income' ? 'Received: ' : 'Paid: ') + esc(r.name) + '</h2><form data-submit="saveRec" data-id="' + esc(r.id) + '">' +
      (r.variable ? '<p class="sub" style="margin-bottom:10px">Variable bill — enter the actual amount.</p>' : '') +
      field('Amount', '<input class="amountin" name="amount" inputmode="decimal" value="' + Math.round(remaining) + '" autofocus>') +
      field('Account', '<select name="account">' + opts(accs, r.account && accs.includes(r.account) ? r.account : accs[0]) + '</select>') +
      '<button class="btn pri block" type="submit">Record</button></form>', { title: 'Record' });
  };
  acts.saveRec = f => {
    const id = f.dataset.id, amount = E.num(f.elements.amount.value); if (!(amount > 0)) return toast('Enter an amount', { error: true });
    store.commit(s => { const t = E.recordRecurring(s, id, amount, f.elements.account.value, FT2.today()); if (t) { s.tx.push(t); E.settleRecurring(s, id); } }, 'record recurring');
    sheet.close(); toast('Recorded', { undo: true }); FT2.render(true);
  };
  acts.undoRec = el => { let ok = false; store.commit(s => { ok = E.undoRecurring(s, el.dataset.id); }, 'undo recurring'); toast(ok ? 'Moved back to pending' : 'Nothing to undo'); FT2.render(true); };
})(typeof self !== 'undefined' ? self : this);
