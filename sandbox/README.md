# FinTrack Flow — sandbox

A separate rebuild of FinTrack as one connected story. **Does not touch the live app**: it writes only `ft2_*` localStorage keys (enforced in `js/store.js`) and only *reads* live keys when you choose "Copy my live data". No emails, no Firebase, no service worker.

Open: `/sandbox/index.html` (GitHub Pages: `.../EMI-Calculator/sandbox/`). Live-data copy only works when served from the same origin as the live app.

## Why
The live app is organised by feature; each screen computed its own "your money". Here one engine (`js/engine.js` + `js/model.js`) feeds every screen, so numbers cannot disagree.

## The story (home screen, six chapters)
1 Transactions → 2 Spend status → 3 Loan status → 4 Where your money goes → 5 Where you can save → 6 Where you are heading.
Every chapter ends with a bridge sentence into the next. Tiers (loan / essential / flexible / avoidable / saving) are identical everywhere.
Adding an entry shows its live impact (account balance, category plan, safe-to-spend today) before you save.

## Parity with live app
| Feature | Sandbox |
|---|---|
| Accounts, transfers | yes (More) |
| Entries: add/edit/delete, categories, subcategories, make-recurring | yes |
| Budgets: required/planned/nature, carry-forward | yes (Plan → Budget) |
| Loans: pay full/part, undo, add/edit/close, avalanche vs snowball | yes |
| Recurring: pending/paid, record, undo, suggestions (bottom) | yes |
| Goals, safety net | yes (adds are recorded as Savings entries) |
| Insights / leaks / double charges / what-if | yes (new) |
| Backup import (FullBackup/FlowBackup), JSON/CSV export, theme, privacy blur | yes |
| Firebase sync, AI advisor, emails, PIN lock, horizon budgets, calendar, receipts | deferred / off |

## Tests
`node sandbox/tests/engine.test.js` (31 invariants: flows sum, EMI paid moves committed by exactly the EMI, impact preview matches, etc.).

## Promotion plan
Keep live app untouched → use sandbox with a copy of real data for a few weeks → move screens one at a time behind a flag, reusing `engine.js`/`model.js` unchanged. Baseline of the live app: branch `stable-baseline`.
