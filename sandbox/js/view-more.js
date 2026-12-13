/* FinTrack Flow — More: accounts, categories, data (import/export/reset), settings. */
(function (root) {
  'use strict';
  const E = root.FTE, FT2 = root.FT2, store = FT2.store, A = FT2.A, acts = FT2.acts;
  const { esc, icon, chip, field, opts, sheet, toast } = FT2;
  const S = () => store.state;

  FT2.views.more = function () {
    const st = S(), bal = E.balances(st), meta = store.meta(), live = store.liveAvailable();
    let h = '<h1 class="mid" style="margin-bottom:12px">More</h1>';
    h += '<div class="banner">' + icon('info', 16) + '<span><b>Sandbox.</b> Data lives in separate <code>ft2_</code> storage and never touches your live app. Emails and cloud sync are off here.</span></div>';
    h += '<div class="sec"><h2>Accounts</h2><button data-act="editAcc" data-name="">+ Add</button></div><div class="card" style="padding:4px 16px">' + (st.accounts.length ? '<div class="list">' + st.accounts.map(a => '<div class="li"><button class="grow" style="text-align:left" data-act="editAcc" data-name="' + esc(a.name) + '"><span class="t">' + esc(a.name) + '</span></button><a class="mute" href="#/activity?account=' + encodeURIComponent(a.name) + '">entries</a><b class="amt ' + (bal[a.name] < 0 ? 'over' : '') + '">' + esc(E.inr(bal[a.name])) + '</b></div>').join('') + '<div class="li"><span class="grow sub">Total</span><b class="amt">' + esc(E.inr(E.liquid(st))) + '</b></div></div>' : '<div class="empty">No accounts yet.</div>') + '</div>';
    h += '<div class="row" style="gap:8px;margin-top:-2px"><button class="btn grow" data-act="addTx" data-type="Transfer">' + icon('swap', 16) + ' Transfer between accounts</button></div>';
    h += '<div class="sec"><h2>Categories</h2></div><div class="card"><div class="sub" style="margin-bottom:6px">Expense</div><div class="chips">' + st.expenseCategories.map(c => '<button data-act="delCat" data-k="expense" data-c="' + esc(c) + '" title="Remove">' + esc(c) + '</button>').join('') + '<button data-act="addCat" data-k="expense">+ add</button></div><div class="sub" style="margin-bottom:6px">Income</div><div class="chips" style="margin:0">' + st.incomeCategories.map(c => '<button data-act="delCat" data-k="income" data-c="' + esc(c) + '">' + esc(c) + '</button>').join('') + '<button data-act="addCat" data-k="income">+ add</button></div><p class="mute" style="margin-top:8px">Tap a category to remove it (existing entries keep their label).</p></div>';
    h += '<div class="sec"><h2>Settings</h2></div><div class="card"><div class="seg">' + [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']].map(([v, l]) => '<button class="' + ((st.settings.theme || 'dark') === v ? 'on' : '') + '" data-act="theme" data-v="' + v + '">' + l + '</button>').join('') + '</div>' +
      field('Cash buffer to keep untouched', '<input inputmode="decimal" value="' + (st.settings.buffer || '') + '" placeholder="0" data-change="setBuffer">', 'Reduces what the app calls "free" to spend.') + '</div>';
    h += '<div class="sec"><h2>Data</h2><span class="mute">' + esc(meta.source || 'empty') + '</span></div><div class="card"><div class="list">' +
      '<button class="li" style="width:100%;text-align:left" data-act="loadDemo"><span class="grow">Load sample data</span>' + icon('chevR', 16) + '</button>' +
      (live ? '<button class="li" style="width:100%;text-align:left" data-act="importLive"><span class="grow">Re-copy from live app<br><span class="sub">Read-only; replaces sandbox data</span></span>' + icon('chevR', 16) + '</button>' : '<div class="li"><span class="grow sub">Live-app copy needs the same address as your live app.</span></div>') +
      '<label class="li" style="cursor:pointer"><span class="grow">Import backup file</span>' + icon('chevR', 16) + '<input type="file" accept=".json,application/json" data-change="importFile" hidden></label>' +
      '<button class="li" style="width:100%;text-align:left" data-act="exportJson"><span class="grow">Export all data (JSON)</span>' + icon('down', 16) + '</button>' +
      '<button class="li" style="width:100%;text-align:left" data-act="exportCsv"><span class="grow">Export entries (CSV)</span>' + icon('down', 16) + '</button>' +
      '<button class="li dng" style="width:100%;text-align:left;color:var(--coral)" data-act="resetAll"><span class="grow">Erase sandbox data</span>' + icon('trash', 16) + '</button></div></div>';
    h += '<p class="mute" style="text-align:center;margin:18px 0">Not in the sandbox yet: Firebase sync, AI advisor, scheduled emails, PIN lock, calendar view.</p>';
    return h;
  };
  acts.editAcc = el => {
    const name = el.dataset.name, a = name ? S().accounts.find(x => x.name === name) : null;
    sheet.open('<h2>' + (a ? 'Edit account' : 'New account') + '</h2><form data-submit="saveAcc" data-orig="' + esc(name) + '">' + field('Name', '<input name="name" value="' + esc(a ? a.name : '') + '" autofocus>') + field('Opening balance', '<input name="init" inputmode="decimal" value="' + (a ? a.initialBalance : '') + '">', 'Money in it before your first entry. Negative for credit cards.') +
      '<div class="row" style="gap:8px">' + (a ? '<button type="button" class="btn dng" data-act="delAcc" data-name="' + esc(name) + '">' + icon('trash', 16) + '</button>' : '') + '<button class="btn pri grow" type="submit">Save</button></div></form>', { title: 'Account' });
  };
  acts.saveAcc = f => {
    const orig = f.dataset.orig, name = f.elements.name.value.trim(), init = E.num(f.elements.init.value); if (!name) return toast('Name required', { error: true });
    if (name !== orig && S().accounts.some(a => a.name === name)) return toast('That account already exists', { error: true });
    store.commit(s => { if (orig) { const a = s.accounts.find(x => x.name === orig); a.name = name; a.initialBalance = init; if (name !== orig) s.tx.forEach(t => { if (t.account === orig) t.account = name; if (t.toAccount === orig) t.toAccount = name; }); } else s.accounts.push({ name, initialBalance: init }); }, 'account');
    sheet.close(); toast('Saved', { undo: true }); FT2.render(true);
  };
  acts.delAcc = el => {
    const n = el.dataset.name, used = S().tx.filter(t => t.account === n || t.toAccount === n).length;
    if (used) return toast(used + ' entries use ' + n + '. Move or delete them first.', { error: true });
    store.commit(s => { s.accounts = s.accounts.filter(a => a.name !== n); }, 'delete account'); sheet.close(); toast('Account removed', { undo: true }); FT2.render(true);
  };
  acts.addCat = el => {
    const k = el.dataset.k; sheet.open('<h2>New ' + k + ' category</h2><form data-submit="saveCat" data-k="' + k + '">' + field('Name', '<input name="name" autofocus>') + '<button class="btn pri block" type="submit">Add</button></form>', { title: 'Category' });
  };
  acts.saveCat = f => { const n = f.elements.name.value.trim(); if (!n) return; const k = f.dataset.k; store.commit(s => { const l = k === 'income' ? s.incomeCategories : s.expenseCategories; if (!l.some(x => E.norm(x) === E.norm(n))) l.push(n); }, 'category'); sheet.close(); FT2.render(true); };
  acts.delCat = el => { const k = el.dataset.k, c = el.dataset.c; store.commit(s => { const key = k === 'income' ? 'incomeCategories' : 'expenseCategories'; s[key] = s[key].filter(x => x !== c); }, 'remove category'); toast('Removed ' + c, { undo: true }); FT2.render(true); };
  acts.theme = el => { const v = el.dataset.v; store.commit(s => { s.settings.theme = v; }, 'theme'); FT2.applyTheme(); FT2.render(true); };
  acts.setBuffer = el => { store.commit(s => { s.settings.buffer = E.num(el.value); }, 'buffer'); toast('Saved'); };
  const dl = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  acts.exportJson = () => dl('flow-sandbox-' + FT2.today() + '.json', store.exportJson(), 'application/json');
  acts.exportCsv = () => dl('flow-entries-' + FT2.today() + '.csv', store.exportCsv(), 'text/csv');
  acts.resetAll = () => { if (!confirm('Erase all sandbox data? Your live app is not affected.')) return; store.reset(); toast('Sandbox cleared'); FT2.go('#/story'); FT2.render(); };
})(typeof self !== 'undefined' ? self : this);
