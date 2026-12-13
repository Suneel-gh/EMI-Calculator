/* Flow 2 — boot */
(function (root) {
  'use strict';
  const FT2 = root.FT2, E = root.FTE, store = FT2.store, A = FT2.A, icon = FT2.icon;
  FT2.applyTheme = function () { const t = (store.state.settings || {}).theme, el = document.documentElement; if (t === 'light' || t === 'dark') el.setAttribute('data-theme', t); else el.removeAttribute('data-theme'); };
  try { const q = new URLSearchParams(location.search).get('today'); if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) FT2.fixedToday = q; } catch (_) {}
  E.setCurrency(store.state.settings.currency);
  A.month = FT2.curMonth();
  const tabs = [['today', 'home', 'Today'], ['spend', 'list', 'Spend'], ['plan', 'pie', 'Plan'], null, ['loans', 'scale', 'Loans'], ['money', 'wallet', 'Money'], ['you', 'user', 'You']];
  document.querySelector('#nav').innerHTML = tabs.map(t => t ? '<a href="#' + t[0] + '" data-tab="' + t[0] + '">' + icon(t[1], 20) + '<span>' + t[2] + '</span></a>' : '<button class="nb" data-act="addTx" aria-label="Add entry"><span class="plus">' + icon('plus', 26) + '</span></button>').join('');
  document.querySelector('#privBtn').addEventListener('click', () => {});
  store.subscribe((kind, msg) => { if (kind === 'error') FT2.toast(msg, { error: true }); });
  FT2.applyTheme();
  const start = (location.hash || '').slice(1);
  if (['today', 'spend', 'plan', 'loans', 'money', 'you'].includes(start)) FT2.route = { path: [start], q: {} };
  FT2.render();
})(typeof self !== 'undefined' ? self : this);
