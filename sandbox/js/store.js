/* FinTrack Flow — storage. Everything lives under the ft2_ prefix; the live app's keys are only ever READ (never written). */
(function (root) {
  'use strict';
  const E = root.FTE, PREFIX = 'ft2_', KEY = PREFIX + 'state_v1';
  const LIVE_KEYS = ['expense_records', 'expense_accounts', 'expense_categories', 'income_categories', 'expense_subcategories', 'debt_records', 'monthly_budgets_v1', 'budget_category_behaviours_v1', 'fintrack_recurring_v1', 'fintrack_savings_goals_v1', 'fintrack_app_config', 'fintrack_deleted_expense_ids_v1', 'fintrack_default_timezone_v1'];

  const ls = {
    get(k) { try { return root.localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { if (k.indexOf(PREFIX) !== 0) throw new Error('Sandbox may only write ft2_ keys, refused: ' + k); try { root.localStorage.setItem(k, v); return true; } catch (_) { return false; } },
    del(k) { if (k.indexOf(PREFIX) !== 0) throw new Error('Sandbox may only delete ft2_ keys, refused: ' + k); try { root.localStorage.removeItem(k); } catch (_) {} },
  };
  const readJson = k => { const v = ls.get(k); if (v == null) return null; try { return JSON.parse(v); } catch (_) { return null; } };

  let S = E.normalize(readJson(KEY) || {}), listeners = [], undoStack = [], meta = readJson(PREFIX + 'meta') || {};
  const clone = o => JSON.parse(JSON.stringify(o));
  function persist() { const ok = ls.set(KEY, JSON.stringify(S)); if (!ok) notify('error', 'Could not save — browser storage is full or blocked.'); }
  function notify(kind, msg) { listeners.forEach(f => { try { f(kind, msg); } catch (e) { console.warn(e); } }); }

  const api = {
    get state() { return S; },
    meta() { return meta; },
    setMeta(patch) { meta = { ...meta, ...patch }; ls.set(PREFIX + 'meta', JSON.stringify(meta)); },
    subscribe(f) { listeners.push(f); },
    /** mutate state: fn(S) may change S in place. A snapshot is kept for Undo. */
    commit(fn, label) {
      undoStack.push({ snap: clone(S), label: label || '' }); if (undoStack.length > 15) undoStack.shift();
      fn(S); S = E.normalize(S); E.setCurrency(S.settings.currency); persist(); notify('change', label || '');
    },
    canUndo() { return undoStack.length > 0; },
    undo() { const u = undoStack.pop(); if (!u) return false; S = E.normalize(u.snap); persist(); notify('change', 'undo'); return true; },
    replace(raw, label) { undoStack.push({ snap: clone(S), label: label || 'replace' }); S = E.normalize(raw); E.setCurrency(S.settings.currency); persist(); notify('change', label || 'replace'); },
    isEmpty() { return !S.tx.length && !S.loans.length && !S.accounts.length; },
    loadDemo(D, today) { api.replace(D.make(today), 'demo'); api.setMeta({ source: 'demo', loadedAt: Date.now() }); },
    reset() { api.replace({}, 'reset'); api.setMeta({ source: 'empty', loadedAt: Date.now() }); },

    /* ----- read-only copy from the live FinTrack app (same browser origin) ----- */
    liveAvailable() { return LIVE_KEYS.slice(0, 6).some(k => ls.get(k) != null); },
    liveSummary() {
      const tx = readJson('expense_records') || [], loans = readJson('debt_records') || [], acc = readJson('expense_accounts') || [];
      return { tx: Array.isArray(tx) ? tx.length : 0, loans: Array.isArray(loans) ? loans.length : 0, accounts: Array.isArray(acc) ? acc.length : 0 };
    },
    importLive() {
      const g = k => readJson(k), cfg = g('fintrack_app_config') || {};
      const raw = {
        tx: g('expense_records') || [], accounts: g('expense_accounts') || [], expenseCategories: g('expense_categories') || [], incomeCategories: g('income_categories') || [], subcategories: g('expense_subcategories') || {},
        loans: g('debt_records') || [], budgets: g('monthly_budgets_v1') || {}, behaviours: g('budget_category_behaviours_v1') || {}, recurring: g('fintrack_recurring_v1') || [], goals: g('fintrack_savings_goals_v1') || [],
        deletedIds: g('fintrack_deleted_expense_ids_v1') || [], settings: { ...S.settings, currency: cfg.mainCurrency || 'INR', tz: ls.get('fintrack_default_timezone_v1') || 'Asia/Kolkata' },
      };
      const gone = new Set((raw.deletedIds || []).map(String)); raw.tx = raw.tx.filter(t => !gone.has(String(t.id)));
      api.replace(raw, 'import-live'); api.setMeta({ source: 'live copy', loadedAt: Date.now() });
      return api.liveSummary();
    },

    /* ----- backup files ----- */
    importBackup(text) {
      let j; try { j = JSON.parse(text); } catch (_) { throw new Error('That file is not valid JSON.'); }
      let raw;
      if (j && j.format === 'FinTrackFullBackup') raw = {
        tx: j.expenseRecords || [], accounts: j.accountsList || [], expenseCategories: j.expenseCategories || [], incomeCategories: j.incomeCategories || [], loans: j.debtRecords || [], budgets: j.monthlyBudgets || {},
        recurring: j.fintrackRecurring || [], goals: j.fintrackGoals || [], deletedIds: j.deletedExpenseIds || [], behaviours: j.behaviours || {}, subcategories: j.subcategories || {}, settings: { ...S.settings, currency: (j.appConfig && j.appConfig.mainCurrency) || 'INR' },
      };
      else if (j && j.format === 'FinTrackFlowBackup') raw = j.state;
      else throw new Error('Unrecognised backup. Use a FinTrack full backup (.json) or a FinTrack Flow export.');
      api.replace(raw, 'import-file'); api.setMeta({ source: 'file', loadedAt: Date.now() });
    },
    exportJson() {
      return JSON.stringify({ format: 'FinTrackFlowBackup', version: 1, exportedAt: new Date().toISOString(), state: S,
        // same field names as the live app's full backup, so the live app can read these keys when we promote
        expenseRecords: S.tx, accountsList: S.accounts, debtRecords: S.loans, monthlyBudgets: S.budgets, fintrackRecurring: S.recurring, fintrackGoals: S.goals, expenseCategories: S.expenseCategories, incomeCategories: S.incomeCategories }, null, 1);
    },
    exportCsv() {
      const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const head = ['id', 'date', 'type', 'category', 'subcategory', 'account', 'toAccount', 'amount', 'note', 'recurringOccurrenceId', 'emiLoanKey', 'emiMonth'];
      return head.join(',') + '\n' + S.tx.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map(t => head.map(h => q(t[h])).join(',')).join('\n');
    },
    liveKeysTouched() { return 0; },
  };
  E.setCurrency(S.settings.currency);
  root.FT2 = root.FT2 || {}; root.FT2.store = api; root.FT2.ls = ls;
})(typeof self !== 'undefined' ? self : this);
