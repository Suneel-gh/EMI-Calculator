/* FinTrack Flow — boot */
(function (root) {
  'use strict';
  const FT2 = root.FT2, E = root.FTE, store = FT2.store, A = FT2.A;
  FT2.applyTheme = function () { const t = (store.state.settings || {}).theme; const el = document.documentElement; if (t === 'light' || t === 'dark') el.setAttribute('data-theme', t); else el.removeAttribute('data-theme'); };
  try { const q = new URLSearchParams(location.search).get('today'); if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) FT2.fixedToday = q; } catch (_) {}
  E.setCurrency(store.state.settings.currency);
  A.month = FT2.curMonth();
  store.subscribe((kind, msg) => { if (kind === 'error') FT2.toast(msg, { error: true }); });
  FT2.applyTheme();
  if (!location.hash) location.hash = '#/story';
  FT2.render();
})(typeof self !== 'undefined' ? self : this);
