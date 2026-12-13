/* Deterministic demo data, always relative to "today", so every chapter of the story has something to say. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.FTE_DEMO = factory(root.FTE);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  function make(today) {
    const cur = E.monthOf(today), dom = E.dayOf(today);
    let n = 0; const tx = [], id = () => 'demo_' + (++n);
    const add = (mk, day, type, amount, category, subcategory, note, account, extra) => {
      const d = E.dateIn(mk, day); if (d > today) return;
      tx.push({ id: id(), type, date: d, amount, category, subcategory: subcategory || '', account: account || 'HDFC Savings', toAccount: '', note: note || '', ...(extra || {}) });
    };
    // pseudo-random but stable
    let seed = 7; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let i = 5; i >= 0; i--) {
      const mk = E.addMonths(cur, -i), full = i > 0;
      add(mk, 1, 'Income', 125000, 'Salary', '', 'Salary', 'HDFC Savings');
      if (i === 3) add(mk, 12, 'Income', 18000, 'Bonus', '', 'Festival bonus', 'HDFC Savings');
      add(mk, 2, 'Expense', 22000, 'Utilities & Bills', 'Maintenance', 'Rent', 'HDFC Savings');
      add(mk, 4, 'Expense', 2400, 'Utilities & Bills', 'Electricity', 'Electricity', 'HDFC Savings');
      add(mk, 5, 'Expense', 1100, 'Utilities & Bills', 'Internet', 'Broadband', 'HDFC Savings');
      add(mk, 6, 'Expense', 8000, 'Savings', 'Investments', 'SIP Index fund', 'HDFC Savings');
      add(mk, 5, 'Expense', 649, 'Entertainment', 'Subscriptions', 'Netflix', 'ICICI Credit Card');
      add(mk, 8, 'Expense', 299, 'Entertainment', 'Subscriptions', 'Spotify', 'ICICI Credit Card');
      for (let w = 0; w < 4; w++) add(mk, 3 + w * 7, 'Expense', Math.round(2600 + rnd() * 1800), 'Groceries', 'Groceries', 'Supermart', 'HDFC Savings');
      for (let k = 0; k < 6; k++) add(mk, 2 + k * 4 + (k % 2), 'Expense', Math.round(350 + rnd() * 900), 'Food & Dining', k % 2 ? 'Food delivery' : 'Restaurant', k % 2 ? 'Swiggy' : 'Dinner out', 'ICICI Credit Card');
      for (let k = 0; k < 3; k++) add(mk, 4 + k * 9, 'Expense', Math.round(900 + rnd() * 800), 'Fuel & Transport', 'Petrol', 'Petrol', 'HDFC Savings');
      add(mk, 14, 'Expense', Math.round(2500 + rnd() * (i === 0 ? 7500 : 2500)), 'Shopping', 'Online shopping', 'Amazon order', 'ICICI Credit Card');
      if (i % 2 === 0) add(mk, 20, 'Expense', Math.round(1800 + rnd() * 1500), 'Apparel & Styling', 'Clothing', 'Clothes', 'ICICI Credit Card');
      if (i === 1) add(mk, 18, 'Expense', 590, 'Fees & Charges', 'Late fees', 'Card late fee', 'ICICI Credit Card');
      add(mk, 10, 'Expense', 1250, 'Health & Medical', 'Medicines', 'Pharmacy', 'HDFC Savings');
      // EMIs (paid every past month; current month: home paid, car pending)
      add(mk, 5, 'Expense', 30000, 'EMI', 'Home Loan', 'HDFC Home Loan', 'HDFC Savings', { emiLoanKey: 'hdfc home loan', emiMonth: mk, emiPayment: 'full' });
      if (full || dom >= 10) add(mk, 10, 'Expense', 9200, 'EMI', 'Car Loan', 'Car Loan', 'HDFC Savings', { emiLoanKey: 'car loan', emiMonth: mk, emiPayment: 'full' });
      if (full) add(mk, 15, 'Expense', 4800, 'EMI', 'Personal Loan', 'Personal Loan', 'HDFC Savings', { emiLoanKey: 'personal loan', emiMonth: mk, emiPayment: 'full' });
    }
    // a possible double charge this month
    if (dom >= 9) { add(cur, 8, 'Expense', 1499, 'Entertainment', 'Subscriptions', 'Prime Video', 'ICICI Credit Card'); add(cur, 8, 'Expense', 1499, 'Entertainment', 'Subscriptions', 'Prime Video', 'ICICI Credit Card'); }
    if (dom >= 3) tx.push({ id: id(), type: 'Transfer', date: E.dateIn(cur, 3), amount: 15000, category: 'Transfer', subcategory: '', account: 'HDFC Savings', toAccount: 'Cash Wallet', note: 'ATM' });
    const loanStart = E.addMonths(cur, -5);
    const loans = [
      { id: 1, month: loanStart, metric: 'HDFC Home Loan', category: 'Home loan', balance: 2400000, emi: 30000, rate: 8.6, monthsLeft: 120, priority: 'High', dueDay: 5, autoPay: false },
      { id: 2, month: loanStart, metric: 'Car Loan', category: 'Vehicle loan', balance: 380000, emi: 9200, rate: 9.8, monthsLeft: 48, priority: 'Normal', dueDay: Math.min(28, Math.max(1, dom + 2)), autoPay: false },
      { id: 3, month: loanStart, metric: 'Personal Loan', category: 'Personal loan', balance: 150000, emi: 4800, rate: 13.5, monthsLeft: 37, priority: 'High', dueDay: 15, autoPay: false },
    ];
    const rows = [['Utilities & Bills', 27000, 27000, 'essential'], ['EMI', 44000, 44000, 'essential'], ['Groceries', 12000, 14000, 'flexible'], ['Fuel & Transport', 3000, 3500, 'flexible'], ['Health & Medical', 1500, 2500, 'flexible'], ['Food & Dining', 2500, 4000, 'avoidable'], ['Shopping', 0, 3000, 'avoidable'], ['Entertainment', 0, 1500, 'avoidable'], ['Apparel & Styling', 0, 2000, 'avoidable'], ['Savings', 8000, 12000, 'positive']];
    const budgets = {}; for (let i = 5; i >= 0; i--) budgets[E.addMonths(cur, -i)] = rows.map(r => ({ category: r[0], requiredAmount: r[1], plannedAmount: r[2], nature: r[3] }));
    const nextMonth = d => E.nextDue('Monthly', d);
    const recurring = [
      { id: 'rec_rent', name: 'Rent', type: 'expense', amount: 22000, frequency: 'Monthly', nextDate: nextMonth(E.dateIn(cur, 2)) , category: 'Utilities & Bills', subcategory: 'Maintenance', account: 'HDFC Savings', variable: false, paidOccurrences: [E.dateIn(cur, 2)], lastRecordedDate: E.dateIn(cur, 2) },
      { id: 'rec_net', name: 'Netflix', type: 'expense', amount: 649, frequency: 'Monthly', nextDate: nextMonth(E.dateIn(cur, 5)), category: 'Entertainment', subcategory: 'Subscriptions', account: 'ICICI Credit Card', variable: false, paidOccurrences: [E.dateIn(cur, 5)], lastRecordedDate: E.dateIn(cur, 5) },
      { id: 'rec_elec', name: 'Electricity', type: 'expense', amount: 2400, frequency: 'Monthly', nextDate: E.dateIn(cur, Math.min(E.daysIn(cur), Math.max(dom + 3, 4))), category: 'Utilities & Bills', subcategory: 'Electricity', account: 'HDFC Savings', variable: true, paidOccurrences: [], lastRecordedDate: '' },
      { id: 'rec_sal', name: 'Salary', type: 'income', amount: 125000, frequency: 'Monthly', nextDate: nextMonth(E.dateIn(cur, 1)), category: 'Salary', subcategory: '', account: 'HDFC Savings', variable: false, paidOccurrences: [E.dateIn(cur, 1)], lastRecordedDate: E.dateIn(cur, 1) },
    ];
    // Netflix/salary/rent txs get the occurrence stamp so they read as paid
    tx.forEach(t => { if (t.date === E.dateIn(cur, 2) && t.note === 'Rent') t.recurringOccurrenceId = 'rec_rent@' + t.date; if (t.date === E.dateIn(cur, 5) && t.note === 'Netflix') t.recurringOccurrenceId = 'rec_net@' + t.date; if (t.date === E.dateIn(cur, 1) && t.note === 'Salary') t.recurringOccurrenceId = 'rec_sal@' + t.date; });
    const goals = [
      { id: 'goal_1', name: 'Emergency fund', target: 400000, saved: 150000, targetDate: E.addMonths(cur, 14) + '-28', monthlyContribution: 15000, priority: 'High', paused: false },
      { id: 'goal_2', name: 'Goa trip', target: 60000, saved: 12000, targetDate: E.addMonths(cur, 4) + '-15', monthlyContribution: 6000, priority: 'Normal', paused: false },
    ];
    return {
      accounts: [{ name: 'HDFC Savings', initialBalance: 90000 }, { name: 'ICICI Credit Card', initialBalance: 0 }, { name: 'Cash Wallet', initialBalance: 3000 }],
      tx, loans, budgets, behaviours: { savings: 'positive', emi: 'essential' }, recurring, goals,
      expenseCategories: ['Groceries', 'Food & Dining', 'Fuel & Transport', 'Utilities & Bills', 'Shopping', 'Health & Medical', 'Entertainment', 'Apparel & Styling', 'Education', 'EMI', 'Savings', 'Fees & Charges', 'Miscellaneous'],
      incomeCategories: ['Salary', 'Bonus', 'Freelance', 'Rental Income', 'Investment Inflow', 'Cashback'], subcategories: {}, settings: { currency: 'INR', tz: 'Asia/Kolkata', buffer: 5000, theme: 'dark' },
    };
  }
  return { make };
});
