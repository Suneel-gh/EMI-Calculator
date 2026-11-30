/**
 * FinTrack Multi-Frequency Financial Intelligence Email Scheduler
 * v124 — explicit transaction subcategory diagnostics and timezone-correct month boundaries.
 *
 * Compatibility contract:
 * - v122 changes only weekly / biweekly / monthly report rendering; daily HTML and calculations remain unchanged.
 * - Existing FT_REPORT_SECRET / FT_REPORT_CONFIG / FT_REPORT_SNAPSHOT properties remain.
 * - Existing doPost action "publish" and sendDailyFinTrackEmail() daily report are retained.
 * - New schedules use separate properties, triggers and report builders.
 * - Set project timezone to Asia/Kolkata.
 */
const FT_PROP_SECRET = 'FT_REPORT_SECRET';
const FT_PROP_CONFIG = 'FT_REPORT_CONFIG';
const FT_PROP_SNAPSHOT = 'FT_REPORT_SNAPSHOT';
const FT_TRIGGER_HANDLER = 'sendDailyFinTrackEmail';

// New isolated multi-period properties. Do not rename the v118 properties above.
const FT_PROP_MULTI_CONFIG = 'FT_REPORT_MULTI_CONFIG';
const FT_PROP_MULTI_META = 'FT_REPORT_MULTI_SNAPSHOT_META';
const FT_PROP_MULTI_PART_PREFIX = 'FT_REPORT_MULTI_SNAPSHOT_PART_';
const FT_MULTI_MAX_BYTES = 380000;
const FT_MULTI_CHUNK_BYTES = 7000;

function setupFinTrackEmailScheduler() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty(FT_PROP_SECRET);
  if (!secret) {
    secret = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty(FT_PROP_SECRET, secret);
  }
  Logger.log('FINTRACK_PRIVATE_KEY=' + secret);
  Logger.log('Copy the FINTRACK_PRIVATE_KEY value into FinTrack > Profile > Financial Intelligence Emails.');
  return 'Setup key generated. Existing key retained if already present. Deploy/update the Web App as a new version.';
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({
    service: 'FinTrack Financial Intelligence Email Scheduler',
    status: 'ready',
    version: 124
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '';
    const data = JSON.parse(raw || '{}');
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty(FT_PROP_SECRET);
    if (!expected || !data.secret || data.secret !== expected) {
      return json_({ ok: false, error: 'Unauthorized' });
    }

    // New independent weekly / mid-month / monthly schedule action.
    // It does not touch the legacy daily config, snapshot or trigger.
    if (data.action === 'publishMulti') {
      return publishMultiSchedules_(data, props);
    }

    // v118 daily publish path — intentionally retained.
    if (data.action !== 'publish') return json_({ ok: false, error: 'Unsupported action' });
    const recipients = Array.isArray(data.recipients)
      ? [...new Set(data.recipients.map(x => String(x).trim().toLowerCase()).filter(validEmail_))]
      : [];
    const enabled = data.enabled === true;
    if (enabled && recipients.length === 0) return json_({ ok: false, error: 'No valid recipients' });

    const time = /^\d{2}:\d{2}$/.test(String(data.time || '')) ? String(data.time) : '08:00';
    const config = { enabled, recipients, time, updatedAt: new Date().toISOString() };
    props.setProperty(FT_PROP_CONFIG, JSON.stringify(config));

    if (enabled) {
      if (!data.snapshot || typeof data.snapshot !== 'object') {
        return json_({ ok: false, error: 'Snapshot missing; submit the latest FinTrack snapshot again.' });
      }
      const snapshotText = JSON.stringify(data.snapshot);
      if (snapshotText.length > 8500) return json_({ ok: false, error: 'Snapshot too large for Script Properties.' });
      props.setProperty(FT_PROP_SNAPSHOT, snapshotText);
      recreateDailyTrigger_(time);
    } else {
      deleteDailyTriggers_();
    }
    return json_({ ok: true, enabled, recipients: recipients.length, time });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/**
 * Existing v118 daily email function. Its report body and calculations are retained.
 */
function sendDailyFinTrackEmail() {
  const props = PropertiesService.getScriptProperties();
  const config = JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}');
  Logger.log('FinTrack report execution started. Enabled=' + !!config.enabled);
  if (!config.enabled) { Logger.log('Skipped: daily email is paused.'); return; }
  if (!Array.isArray(config.recipients) || !config.recipients.length) throw new Error('No recipients configured.');

  const snapshotText = props.getProperty(FT_PROP_SNAPSHOT);
  if (!snapshotText) throw new Error('No FinTrack snapshot has been received yet.');
  const snapshot = JSON.parse(snapshotText);
  const recipients = [...new Set(config.recipients.map(x => String(x).trim().toLowerCase()).filter(validEmail_))];
  if (!recipients.length) throw new Error('No valid recipients configured.');
  const remaining = MailApp.getRemainingDailyQuota();
  if (remaining < recipients.length) throw new Error('Gmail daily recipient quota is insufficient.');

  const generated = new Date(snapshot.generatedAt || 0);
  const ageHours = generated.getTime() ? (Date.now() - generated.getTime()) / 3600000 : Infinity;
  const stale = ageHours > 36;
  const currency = currencySymbol_(snapshot.currency);
  const money = n => currency + ' ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const dateText = generated.getTime()
    ? Utilities.formatDate(generated, snapshot.reportTimezone || Session.getScriptTimeZone(), 'dd MMM yyyy, hh:mm a')
    : 'Unknown';
  const esc = html_;
  const pill = (label, tone) => '<span style="display:inline-block;padding:4px 8px;border-radius:20px;background:' + tone.bg + ';color:' + tone.fg + ';font-size:11px;font-weight:700;line-height:1.3">' + esc(label) + '</span>';
  const card = (label, value, sub, accent) => '<div class="metric" style="box-sizing:border-box;display:inline-block;vertical-align:top;width:48.5%;margin:0 1% 8px 0;padding:13px;border:1px solid #e4e8f0;border-radius:12px;background:#f8fafc"><div style="font-size:11px;color:#64748b">' + esc(label) + '</div><div style="font-size:19px;line-height:1.25;font-weight:800;color:' + (accent || '#172033') + ';margin-top:6px;word-break:break-word">' + esc(value) + '</div>' + (sub ? '<div style="font-size:10px;color:#64748b;margin-top:4px">' + esc(sub) + '</div>' : '') + '</div>';
  const section = (title, subtitle) => '<div style="margin:22px 0 9px"><div style="font-size:16px;font-weight:800;color:#172033">' + esc(title) + '</div>' + (subtitle ? '<div style="font-size:11px;color:#64748b;margin-top:3px">' + esc(subtitle) + '</div>' : '') + '</div>';
  const rowCard = (title, meta, right, body) => '<div style="padding:12px 13px;border:1px solid #e4e8f0;border-radius:12px;background:#fff;margin:0 0 8px"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div style="min-width:0;flex:1"><div style="font-size:13px;font-weight:800;color:#172033;word-break:break-word">' + esc(title) + '</div>' + (meta ? '<div style="font-size:10px;color:#64748b;margin-top:3px">' + esc(meta) + '</div>' : '') + '</div><div style="font-size:13px;font-weight:800;color:#172033;text-align:right;white-space:nowrap">' + esc(right || '') + '</div></div>' + (body ? '<div style="font-size:11px;color:#64748b;margin-top:8px;line-height:1.5">' + body + '</div>' : '') + '</div>';
  const statusTone = status => {
    if (/Exceeded|Overdue/i.test(status)) return { bg:'#fee2e2', fg:'#991b1b' };
    if (/Yet to meet|Review|Due soon|Approaching/i.test(status)) return { bg:'#fef3c7', fg:'#92400e' };
    if (/met|On track|Building/i.test(status)) return { bg:'#dcfce7', fg:'#166534' };
    return { bg:'#e2e8f0', fg:'#334155' };
  };

  const accounts = (snapshot.accounts || []).map(a => rowCard(a.name, 'This month in ' + money(a.monthIn) + ' · out ' + money(a.monthOut), money(a.balance), 'Current calculated balance')).join('');
  const budgets = (snapshot.categories || []).map(c => {
    const tone = statusTone(c.status);
    const values = '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:9px">' +
      '<span style="font-size:10px;background:#f1f5f9;padding:5px 7px;border-radius:7px;color:#475569">Actual <b>' + esc(money(c.actual)) + '</b></span>' +
      (Number(c.required) > 0 ? '<span style="font-size:10px;background:#f1f5f9;padding:5px 7px;border-radius:7px;color:#475569">Required <b>' + esc(money(c.required)) + '</b></span>' : '') +
      (Number(c.planned) > 0 ? '<span style="font-size:10px;background:#f1f5f9;padding:5px 7px;border-radius:7px;color:#475569">Planned <b>' + esc(money(c.planned)) + '</b></span>' : '') + '</div>';
    return rowCard(c.category, c.detail || '', '', pill(c.status || 'Review', tone) + values);
  }).join('');
  const debtReview = (snapshot.debtReview || []).map(d => rowCard(d.name, 'Outstanding ' + money(d.balance) + (d.rate ? ' · ' + Number(d.rate).toFixed(2) + '% rate' : ''), money(d.emi) + ' EMI', '<b style="color:#92400e">' + esc(d.status) + ':</b> ' + esc(d.note))).join('');
  const recurringReview = (snapshot.recurringReview || []).map(r => rowCard(r.name, (r.category ? r.category + ' · ' : '') + 'Due ' + r.due, money(r.amount), '<b style="color:' + (/Overdue/.test(r.status) ? '#991b1b' : '#92400e') + '">' + esc(r.status) + '.</b> Confirm the payment in FinTrack when completed.')).join('');
  const insights = (snapshot.insights || []).map(x => '<li style="margin:0 0 8px;line-height:1.5;color:#334155;font-size:12px">' + esc(x) + '</li>').join('');
  const cautions = (snapshot.cautions || []).map(x => '<li style="margin:0 0 7px;line-height:1.5;color:#7c2d12;font-size:12px">' + esc(x) + '</li>').join('');
  const dailyRows = (snapshot.transactionDetails || []).slice(-30).reverse();
  const dailySubcategoryCount = dailyRows.filter(t => String(t.subcategory ?? t.subCategory ?? t.sub_category ?? t.expenseSubcategory ?? '').trim()).length;
  const transactionDetails = dailyRows.map(t => {
    const category = String(t.category || 'Uncategorised');
    const subcategory = String(t.subcategory ?? t.subCategory ?? t.sub_category ?? t.expenseSubcategory ?? '').trim();
    const note = String(t.note ?? t.description ?? t.notes ?? t.comment ?? '').trim();
    const meta = [t.date, String(t.kind || '').toUpperCase(), 'Category: ' + category, 'Subcategory: ' + (subcategory || 'Not saved on this transaction'), note ? 'Note: ' + note : ''].filter(Boolean).join(' · ');
    return rowCard('Transaction', meta, money(t.amount), '');
  }).join('');
  const freshness = stale
    ? '<div style="padding:11px 12px;border-radius:10px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:11px;line-height:1.5"><b>Snapshot may be stale.</b> Last refreshed ' + esc(dateText) + '. Open FinTrack and refresh report data before relying on these figures.</div>'
    : '<div style="font-size:10px;color:#64748b;margin-top:8px">Figures last refreshed ' + esc(dateText) + ' · timezone ' + esc(snapshot.reportTimezone || Session.getScriptTimeZone()) + '</div>';
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><style>' +
    'body{margin:0;padding:0;background:#eef2f7;font-family:Arial,Helvetica,sans-serif;color:#172033}.wrap{max-width:640px;margin:0 auto;padding:14px}.panel{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:17px;margin-bottom:12px}.grid{font-size:0}.metric{min-width:0}@media only screen and (max-width:480px){.wrap{padding:8px}.panel{padding:13px;border-radius:13px}.metric{width:48%!important;padding:10px!important}.metric div:nth-child(2){font-size:16px!important}.mobile-stack{display:block!important;width:100%!important}}' +
    '</style></head><body><div class="wrap">' +
    '<div style="background:#111827;color:#fff;border-radius:16px;padding:18px;margin-bottom:12px"><div style="font-size:11px;letter-spacing:1.4px;color:#c4b5fd;font-weight:700">FINTRACK · DAILY MONEY BRIEF</div><div style="font-size:23px;font-weight:800;margin-top:7px">Your financial check-in</div><div style="font-size:12px;color:#cbd5e1;margin-top:5px">' + esc(snapshot.month || '') + ' · A clear view of cash, commitments and spending</div></div>' +
    '<div class="panel">' + freshness + section('Overall position', 'Current calculated cash and month-to-date cash flow') +
    '<div class="grid">' + card('Total account balance', money(snapshot.totalCash), 'Across listed FinTrack accounts', '#172033') + card('Income this month', money(snapshot.monthIncome), 'Recorded inflows', '#047857') + card('Expenses this month', money(snapshot.monthExpense), 'Recorded outflows', '#b91c1c') + card('Net cash flow', money(snapshot.monthNetFlow), snapshot.monthNetFlow >= 0 ? 'Income exceeds expenses' : 'Expenses exceed income', snapshot.monthNetFlow >= 0 ? '#047857' : '#b91c1c') + '</div></div>' +
    '<div class="panel">' + section('Spending pulse', 'Expense activity across three useful periods') + '<div class="grid">' +
    card('Yesterday', money(snapshot.yesterdayExpense), 'Previous calendar day', '#172033') + card('This week', money(snapshot.weekExpense), 'Monday to today', '#172033') + card('This month', money(snapshot.monthExpense), 'Month to date', '#172033') + '</div>' +
    (Number(snapshot.previousWeekExpense) > 0 ? '<div style="font-size:11px;color:#64748b;margin-top:3px">Previous 7-day spend: ' + esc(money(snapshot.previousWeekExpense)) + '</div>' : '') + '</div>' +
    '<div class="panel">' + section('Account-wise balances', 'Current balance with this month’s account movement') + (accounts || '<div style="font-size:12px;color:#64748b">No account balances are available in this snapshot.</div>') + '</div>' +
    '<div class="panel">' + section('Budget progress', 'Simple status labels make the next action clear') + (budgets || '<div style="font-size:12px;color:#64748b">No monthly budget categories are configured.</div>') + '<div style="font-size:10px;color:#64748b;line-height:1.5;margin-top:8px">For essential categories, “Yet to meet required” means the required amount has not yet been recorded as spent. “Required met” means it has been reached. “Exceeded planned” means actual spending is above the planned ceiling. Positive/savings categories are assessed as contribution progress.</div></div>' +
    '<div class="panel">' + section('Payments to review', 'Potential commitments based on recorded schedules and transaction history') +
    (debtReview || '<div style="font-size:12px;color:#64748b;margin-bottom:10px">No loan EMI was identified as needing a current-month payment check.</div>') +
    (recurringReview || '<div style="font-size:12px;color:#64748b">No recurring expense is overdue or due within the next 7 days based on saved schedules.</div>') +
    '<div style="font-size:10px;color:#64748b;line-height:1.5;margin-top:9px">These are review prompts, not confirmed unpaid bills. A payment may have been made outside FinTrack or recorded under a different description. Verify with your bank or biller before treating any item as unpaid.</div></div>' +
    '<div class="panel">' + section('Recent transactions', 'Subcategory captured on ' + dailySubcategoryCount + ' of ' + dailyRows.length + ' displayed transactions; each record shows its saved category and note') + (transactionDetails || '<div style="font-size:12px;color:#64748b">No transaction details were included in this snapshot.</div>') + '</div>' +
    '<div class="panel">' + section('Transaction intelligence', 'Patterns inferred from transactions recorded in FinTrack') + (insights ? '<ul style="padding-left:18px;margin:0">' + insights + '</ul>' : '<div style="font-size:12px;color:#64748b">More transaction history is needed to identify useful patterns.</div>') + '</div>' +
    '<div class="panel" style="background:#fffaf0;border-color:#fed7aa">' + section('Attention points', 'Items worth reviewing today') + '<ul style="padding-left:18px;margin:0">' + (cautions || '<li style="font-size:12px;color:#64748b">No additional caution was identified.</li>') + '</ul></div>' +
    '<div style="text-align:center;padding:8px 12px 18px;font-size:10px;color:#64748b;line-height:1.6">Generated from the latest snapshot published by FinTrack.<br>Transfers are excluded from income and expense totals. Payment-review items are estimates based on recorded data, not bank confirmation.<br>This report is a tracking aid, not financial advice.</div>' +
    '</div></body></html>';

  const subject = 'FinTrack Daily Money Brief — ' + (snapshot.month || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM'));
  Logger.log('Validated ' + recipients.length + ' recipients. Snapshot age hours=' + ageHours.toFixed(1));
  recipients.forEach(recipient => {
    Logger.log('Submitting daily report to ' + recipient);
    MailApp.sendEmail({
      to: recipient,
      subject,
      htmlBody: html,
      body: 'FinTrack Daily Money Brief. Open this email in an HTML-capable email client to view your financial summary.'
    });
    Logger.log('Gmail accepted send request for ' + recipient);
  });
  Logger.log('FinTrack daily report send process completed for ' + recipients.length + ' recipient(s).');
}

function publishMultiSchedules_(data, props) {
  const allowed = ['weekly', 'biweekly', 'monthly'];
  const input = data.schedules && typeof data.schedules === 'object' ? data.schedules : {};
  const schedules = {};
  allowed.forEach(key => {
    const x = input[key] || {};
    const recipients = Array.isArray(x.recipients)
      ? [...new Set(x.recipients.map(v => String(v).trim().toLowerCase()).filter(validEmail_))]
      : [];
    const enabled = x.enabled === true;
    if (enabled && !recipients.length) throw new Error('No valid recipients configured for ' + key + '.');
    const time = /^\d{2}:\d{2}$/.test(String(x.time || '')) ? String(x.time) : '08:00';
    schedules[key] = { enabled, recipients, time };
  });

  if (!data.snapshot || typeof data.snapshot !== 'object') throw new Error('Historical snapshot is missing.');
  const snapshotText = JSON.stringify(data.snapshot);
  const bytes = Utilities.newBlob(snapshotText, 'application/json').getBytes().length;
  if (bytes > FT_MULTI_MAX_BYTES) throw new Error('Historical snapshot is too large (' + bytes + ' bytes). Reduce transaction history before publishing.');

  // Store the large history snapshot in byte-safe chunks. The daily v118 snapshot
  // remains in its original single Script Property and is not overwritten.
  const chunks = splitUtf8Chunks_(snapshotText, FT_MULTI_CHUNK_BYTES);
  const allProps = props.getProperties();
  Object.keys(allProps).forEach(k => {
    if (k.indexOf(FT_PROP_MULTI_PART_PREFIX) === 0) props.deleteProperty(k);
  });
  const partProps = {};
  chunks.forEach((chunk, i) => { partProps[FT_PROP_MULTI_PART_PREFIX + i] = chunk; });
  props.setProperties(partProps, false);
  props.setProperty(FT_PROP_MULTI_META, JSON.stringify({
    parts: chunks.length, bytes, generatedAt: data.snapshot.generatedAt || '',
    updatedAt: new Date().toISOString(), historyTruncated: !!data.snapshot.historyTruncated
  }));
  props.setProperty(FT_PROP_MULTI_CONFIG, JSON.stringify({
    schedules, updatedAt: new Date().toISOString()
  }));
  recreateMultiTriggers_(schedules);
  return json_({
    ok: true, action: 'publishMulti',
    enabled: allowed.filter(k => schedules[k].enabled),
    snapshotBytes: bytes, snapshotParts: chunks.length
  });
}

function splitUtf8Chunks_(text, maxBytes) {
  // Encode once, then split on UTF-8 character boundaries. This avoids creating
  // a Blob for every character when a portfolio contains thousands of records.
  const bytes = Utilities.newBlob(text, 'application/json').getBytes();
  const chunks = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + maxBytes, bytes.length);
    if (end < bytes.length) {
      // UTF-8 continuation bytes have the bit pattern 10xxxxxx. Move the
      // boundary backwards so the next chunk starts at a complete code point.
      while (end > start && ((bytes[end] & 0xC0) === 0x80)) end--;
    }
    if (end <= start) throw new Error('Unable to split historical snapshot safely.');
    chunks.push(Utilities.newBlob(bytes.slice(start, end), 'text/plain').getDataAsString('UTF-8'));
    start = end;
  }
  return chunks;
}

function loadMultiSnapshot_() {
  const props = PropertiesService.getScriptProperties();
  const meta = JSON.parse(props.getProperty(FT_PROP_MULTI_META) || '{}');
  if (!meta.parts) throw new Error('No historical snapshot is stored. Open FinTrack and publish a fresh snapshot.');
  let text = '';
  for (let i = 0; i < Number(meta.parts); i++) {
    const part = props.getProperty(FT_PROP_MULTI_PART_PREFIX + i);
    if (part == null) throw new Error('Historical snapshot is incomplete. Publish a fresh snapshot from FinTrack.');
    text += part;
  }
  return { snapshot: JSON.parse(text), meta };
}

function recreateMultiTriggers_(schedules) {
  const handlers = {
    weekly: 'sendWeeklyFinTrackEmail',
    biweekly: 'sendBiweeklyFinTrackEmail',
    monthly: 'sendMonthlyFinTrackEmail'
  };
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(t => {
    if (Object.values(handlers).indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  Object.keys(handlers).forEach(key => {
    const s = schedules[key];
    if (!s || !s.enabled) return;
    const hm = String(s.time || '08:00').split(':').map(Number);
    const hour = Math.max(0, Math.min(23, hm[0] || 0));
    const minute = Math.max(0, Math.min(59, hm[1] || 0));
    let builder = ScriptApp.newTrigger(handlers[key]).timeBased();
    if (key === 'weekly') {
      builder.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).nearMinute(minute).create();
    } else if (key === 'biweekly') {
      builder.everyMonths(1).onMonthDay(15).atHour(hour).nearMinute(minute).create();
    } else {
      builder.everyMonths(1).onMonthDay(1).atHour(hour).nearMinute(minute).create();
    }
  });
}

function sendWeeklyFinTrackEmail() { sendFinTrackPeriodEmail_('weekly'); }
function sendBiweeklyFinTrackEmail() { sendFinTrackPeriodEmail_('biweekly'); }
function sendMonthlyFinTrackEmail() { sendFinTrackPeriodEmail_('monthly'); }


function sendFinTrackPeriodEmail_(period) {
  const props = PropertiesService.getScriptProperties();
  const config = JSON.parse(props.getProperty(FT_PROP_MULTI_CONFIG) || '{}');
  const schedule = config.schedules && config.schedules[period];
  if (!schedule || !schedule.enabled) { Logger.log(period + ' report paused; skipped.'); return; }
  const recipients = [...new Set((schedule.recipients || []).map(x => String(x).trim().toLowerCase()).filter(validEmail_))];
  if (!recipients.length) throw new Error('No recipients configured for ' + period + '.');
  if (MailApp.getRemainingDailyQuota() < recipients.length) throw new Error('Gmail daily recipient quota is insufficient.');

  const loaded = loadMultiSnapshot_();
  const snapshot = loaded.snapshot;
  const generated = new Date(snapshot.generatedAt || 0);
  const ageHours = generated.getTime() ? (Date.now() - generated.getTime()) / 3600000 : Infinity;
  const staleHours = period === 'weekly' ? 72 : 96;
  const reportTimezone = snapshot.reportTimezone || Session.getScriptTimeZone();
  const range = getReportRange_(period, new Date(), reportTimezone);
  const previousRange = getPreviousReportRange_(period, range);
  const current = summarizePeriod_(snapshot, range.start, range.end);
  const previous = summarizePeriod_(snapshot, previousRange.start, previousRange.end);
  const money = n => currencySymbol_(snapshot.currency) + ' ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const esc = html_;
  const title = period === 'weekly' ? 'Weekly Financial Review' : period === 'biweekly' ? 'Biweekly Financial Review' : 'Monthly Financial Review';
  const comparisonLabel = period === 'weekly' ? 'Previous completed week' : period === 'biweekly' ? 'Previous month · days 1–14' : 'Previous completed month';
  const rangeText = range.start + ' to ' + range.end;
  const stale = ageHours > staleHours;
  const freshness = stale
    ? '<div class="notice"><b>Data may be out of date.</b> The latest FinTrack snapshot is ' + esc(ageHours.toFixed(1)) + ' hours old. Refresh FinTrack and save again for the latest figures.</div>'
    : '<div class="fresh">Snapshot updated ' + esc(Utilities.formatDate(generated, Session.getScriptTimeZone(), 'dd MMM yyyy, hh:mm a')) + ' · ' + esc(Session.getScriptTimeZone()) + '</div>';

  // Category completion is measured against the saved monthly target, using actual
  // transactions from the first of that month through the report period end.
  const budgetMonthKey = range.monthKey;
  const budgetEntry = (snapshot.budgetHistory || []).find(x => x.month === budgetMonthKey);
  const budgets = budgetEntry && Array.isArray(budgetEntry.categories) ? budgetEntry.categories : [];
  const monthStart = budgetMonthKey + '-01';
  const budgetToDate = summarizePeriod_(snapshot, monthStart, range.end);
  const categoryRows = budgets.map(b => {
    const key = String(b.category || '').trim().toLowerCase();
    const actual = Object.entries(budgetToDate.categories).reduce((sum, entry) =>
      sum + (String(entry[0] || '').trim().toLowerCase() === key ? Number(entry[1]) || 0 : 0), 0);
    const planned = Math.max(0, Number(b.planned) || 0);
    const required = Math.max(0, Number(b.required) || 0);
    const positive = ['positive','saving','savings','goal'].indexOf(String(b.nature || '').toLowerCase()) >= 0;
    const target = planned || required;
    const pct = target > 0 ? actual / target * 100 : null;
    return { category:String(b.category || 'Uncategorised'), actual, target, pct, positive, planned, required };
  }).filter(x => x.target > 0).sort((a,b) => {
    const ap = a.pct == null ? -1 : a.pct, bp = b.pct == null ? -1 : b.pct;
    return bp - ap;
  });

  const accountRows = (snapshot.accounts || []).slice().sort((a,b) => (Number(b.balance)||0)-(Number(a.balance)||0));
  const totalAccountBalance = accountRows.reduce((sum, a) => sum + (Number(a.balance) || 0), 0);
  const moneyDelta = (value, prior) => {
    const diff = value - prior;
    if (!prior) return diff === 0 ? 'No change · no prior baseline' : (diff > 0 ? '+' : '−') + money(Math.abs(diff)) + ' · new baseline';
    const pct = Math.abs(diff / prior * 100);
    const direction = diff > 0 ? '↑' : diff < 0 ? '↓' : '→';
    return direction + ' ' + (diff > 0 ? '+' : diff < 0 ? '−' : '') + money(Math.abs(diff)) + ' (' + pct.toFixed(1) + '%)';
  };
  const metricCard = (label, value, prior, accent) =>
    '<div class="metric"><div class="metric-label">' + esc(label) + '</div><div class="metric-value ' + accent + '">' + esc(money(value)) + '</div><div class="metric-compare">' + esc(moneyDelta(value, prior)) + '</div></div>';

  const accountHtml = accountRows.length ? accountRows.map(a =>
    '<div class="line-row"><span class="line-name">' + esc(a.name || 'Account') + '</span><b>' + esc(money(a.balance)) + '</b></div>'
  ).join('') + '<div class="line-row" style="border-top:2px solid #dbe3ed;font-weight:800"><span>Total across accounts</span><b>' + esc(money(totalAccountBalance)) + '</b></div>' : '<p class="empty">No account balances were included in the latest snapshot.</p>';

  // Additional decision metrics are calculated only from published records.
  const savingsRate = current.income > 0 ? current.net / current.income * 100 : null;
  const topExpenseCategories = Object.entries(current.categories).sort((a,b)=>b[1]-a[1]).slice(0,3);
  const monthDays = new Date(Number(range.monthKey.slice(0,4)), Number(range.monthKey.slice(5,7)), 0).getDate();
  const elapsedDays = Math.max(1, Number(range.end.slice(8,10)));
  const projectedMonthExpense = period === 'biweekly' && current.expense > 0 ? current.expense / elapsedDays * monthDays : null;
  const remainingPlanned = categoryRows.filter(c => !c.positive && c.target > 0).reduce((sum,c)=>sum+Math.max(0,c.target-c.actual),0);
  const monthlyTrend = [];
  if (period === 'monthly') {
    const endDate = parseDateKey_(range.end);
    for (let i=2; i>=0; i--) {
      const d = new Date(endDate.getFullYear(), endDate.getMonth()-i, 1);
      const k = dateKey_(d).slice(0,7);
      const lastDay = new Date(d.getFullYear(), d.getMonth()+1, 0).getDate();
      const m = summarizePeriod_(snapshot, k+'-01', k+'-'+String(lastDay).padStart(2,'0'));
      monthlyTrend.push({month:k,income:m.income,expense:m.expense,net:m.net});
    }
  }
  const debtRows = (snapshot.debtPosition || []).filter(d => Number(d.balance)>0);
  const totalDebt = debtRows.reduce((sum,d)=>sum+(Number(d.balance)||0),0);
  const totalEmi = debtRows.reduce((sum,d)=>sum+(Number(d.emi)||0),0);

  const budgetHtml = categoryRows.length ? categoryRows.map(c => {
    const pctText = c.pct == null ? '—' : c.pct.toFixed(0) + '%';
    const width = c.pct == null ? 0 : Math.max(0, Math.min(100, c.pct));
    const state = c.positive ? (c.pct >= 100 ? 'Target reached' : 'Contribution progress') :
      (c.pct > 100 ? 'Over target' : c.pct >= 80 ? 'Near limit' : 'Within target');
    const tone = c.positive ? 'green' : c.pct > 100 ? 'red' : c.pct >= 80 ? 'amber' : 'green';
    return '<div class="budget-row"><div class="budget-head"><span class="line-name">' + esc(c.category) + '</span><b>' + esc(pctText) + '</b></div>' +
      '<div class="bar"><span class="bar-' + tone + '" style="width:' + width.toFixed(1) + '%"></span></div>' +
      '<div class="budget-foot"><span>' + esc(state) + '</span><span>' + esc(money(c.actual)) + ' / ' + esc(money(c.target)) + '</span></div></div>';
  }).join('') : '<p class="empty">No saved monthly category targets are available for ' + esc(budgetMonthKey) + '.</p>';

  // Short, evidence-led takeaways. Avoid calling lower spend a "win" when income
  // also fell, and do not label high essential-budget use as overspending.
  const wins = [], review = [], changes = [];
  if (current.net > 0) wins.push('Positive net cash flow of ' + money(current.net) + ' for this period.');
  if (savingsRate !== null && savingsRate > 0) wins.push('Recorded net cash flow represents ' + savingsRate.toFixed(1) + '% of recorded income for this period.');
  if (current.expense < previous.expense && previous.expense > 0)
    wins.push('Expenses fell ' + Math.abs((current.expense-previous.expense)/previous.expense*100).toFixed(1) + '% versus the comparison period.');
  if (current.income > previous.income && previous.income > 0)
    wins.push('Income increased ' + ((current.income-previous.income)/previous.income*100).toFixed(1) + '% versus the comparison period.');
  const withinTargets = categoryRows.filter(c => !c.positive && c.pct != null && c.pct <= 100);
  if (withinTargets.length) wins.push(withinTargets.length + ' of ' + categoryRows.filter(c=>!c.positive).length + ' spending categories are within their saved monthly target.');
  if (!wins.length) wins.push('No clear improvement can be confirmed from this period’s recorded figures yet.');

  if (current.net < 0) review.push('Expenses exceeded income by ' + money(Math.abs(current.net)) + '.');
  if (period === 'biweekly' && projectedMonthExpense !== null) review.push('At the first-half daily spending pace, full-month expenses could reach ' + money(projectedMonthExpense) + '. This is a run-rate estimate, not a bill-aware forecast.');
  if (current.expense > previous.expense && previous.expense > 0)
    review.push('Expenses increased ' + ((current.expense-previous.expense)/previous.expense*100).toFixed(1) + '% versus the comparison period.');
  const over = categoryRows.filter(c => !c.positive && c.pct != null && c.pct > 100).sort((a,b)=>b.pct-a.pct);
  if (over.length) review.push(over.slice(0,2).map(c=>c.category + ' is at ' + c.pct.toFixed(0) + '% of its monthly target').join('; ') + '.');
  const near = categoryRows.filter(c => !c.positive && c.pct != null && c.pct >= 80 && c.pct <= 100);
  if (near.length && review.length < 2) review.push(near.slice(0,2).map(c=>c.category + ' is nearing its monthly target (' + c.pct.toFixed(0) + '% used)').join('; ') + '.');
  if (!review.length) review.push('No major cash-flow or category-target pressure is visible in the saved data.');

  if (over.length) changes.push('Review ' + over[0].category + ' first; confirm whether the excess is essential, one-off or avoidable before changing its target.');
  if (current.net < 0) changes.push('Protect upcoming essential payments and pause avoidable commitments until the cash-flow gap is understood.');
  else if (current.net > 0) changes.push('Allocate part of the surplus to a named savings goal, emergency reserve or planned debt reduction after upcoming bills are covered.');
  if (!changes.length) changes.push('Keep the current plan and review the categories closest to their monthly limits before the next period.');
  if (period === 'weekly') changes.push('Set one realistic spending guardrail for the largest controllable category this week.');
  else if (period === 'biweekly') changes.push('For days 15 to month-end, reserve essential bills due before treating any unspent allowance as available.');
  else changes.push('Carry forward the targets that worked; adjust only categories showing a repeated mismatch.');

  const bulletList = arr => '<ul class="bullets">' + arr.slice(0,2).map(x=>'<li>' + esc(x) + '</li>').join('') + '</ul>';
  const freshnessDate = snapshot.accountBalancesAsOf || (snapshot.generatedAt ? Utilities.formatDate(generated, snapshot.reportTimezone || Session.getScriptTimeZone(), 'dd MMM yyyy') : 'unknown date');
  const historyNote = snapshot.historyTruncated
    ? '<p class="small warning">Some older transactions were omitted from the published history; comparisons may be incomplete.</p>' : '';
  const transactionDetailsHtml = renderTransactionDetails_(snapshot, range, money);
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><style>' +
    'body{margin:0;background:#eef2f7;color:#172033;font-family:Arial,Helvetica,sans-serif}.wrap{max-width:620px;margin:auto;padding:10px}.hero{background:#111827;color:#fff;border-radius:16px;padding:18px;margin-bottom:10px}.eyebrow{font-size:10px;letter-spacing:1.4px;color:#c4b5fd;font-weight:800}.title{font-size:22px;font-weight:800;margin-top:7px}.sub{font-size:11px;color:#cbd5e1;margin-top:5px}.panel{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:13px;margin-bottom:10px}.section{font-size:15px;font-weight:800;margin:0 0 4px}.muted,.small{font-size:10px;color:#64748b;line-height:1.5}.fresh{font-size:10px;color:#64748b;margin-bottom:9px}.notice{padding:9px;background:#fff7ed;border:1px solid #fed7aa;border-radius:9px;color:#9a3412;font-size:11px;margin-bottom:9px}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.metric{min-width:0;padding:11px;border:1px solid #e2e8f0;border-radius:11px;background:#f8fafc}.metric-label{font-size:10px;color:#64748b}.metric-value{font-size:18px;font-weight:800;margin-top:5px;overflow-wrap:anywhere}.green{color:#047857}.red{color:#b91c1c}.amber{color:#b45309}.metric-compare{font-size:10px;color:#64748b;margin-top:5px;line-height:1.35}.line-row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid #edf0f4;font-size:12px}.line-row:last-child{border:0}.line-name{min-width:0;overflow-wrap:anywhere}.line-row b{white-space:nowrap;font-size:12px}.budget-row{padding:9px 0;border-bottom:1px solid #edf0f4}.budget-row:last-child{border:0}.budget-head,.budget-foot{display:flex;justify-content:space-between;gap:8px;font-size:11px}.budget-head b{white-space:nowrap}.budget-foot{font-size:9px;color:#64748b;margin-top:5px}.bar{height:6px;background:#e9edf3;border-radius:20px;overflow:hidden;margin-top:6px}.bar span{display:block;height:100%;border-radius:20px}.bar-green{background:#10b981}.bar-amber{background:#f59e0b}.bar-red{background:#ef4444}.bullets{padding-left:17px;margin:7px 0 0}.bullets li{font-size:11px;line-height:1.5;margin:0 0 6px}.empty{font-size:11px;color:#64748b}.warning{color:#b45309}@media(max-width:360px){.wrap{padding:7px}.panel{padding:11px}.metric-value{font-size:16px}}</style></head><body><div class="wrap">' +
    '<div class="hero"><div class="eyebrow">FINTRACK · FINANCIAL ADVISOR</div><div class="title">' + esc(title) + '</div><div class="sub">' + esc(rangeText) + '</div><div class="sub">Compared with ' + esc(previousRange.start + ' to ' + previousRange.end) + '</div></div>' +
    '<div class="panel">' + freshness + '<div class="section">Cash flow · ' + esc(comparisonLabel) + '</div><div class="muted">Current period value, followed by change against the comparison period</div><div class="metrics">' +
    metricCard('Income',current.income,previous.income,'green') + metricCard('Expenses',current.expense,previous.expense,'red') + metricCard('Net cash flow',current.net,previous.net,current.net>=0?'green':'red') +
    '</div></div>' +
    '<div class="panel"><div class="section">Account-wise balances</div><div class="muted">Current balances as of ' + esc(freshnessDate) + ' · current snapshot, not historical period-end balances</div>' + accountHtml + '</div>' +
    (period === 'weekly' ? '<div class="panel"><div class="section">Where the week’s spending went</div><div class="muted">Largest recorded expense categories for this completed week</div>' + (topExpenseCategories.length ? topExpenseCategories.map(x=>'<div class="line-row"><span class="line-name">'+esc(x[0])+'</span><b>'+esc(money(x[1]))+'</b></div>').join('') : '<p class="empty">No expenses recorded in this week.</p>') + (savingsRate !== null ? '<p class="small">Net cash flow was '+esc(savingsRate.toFixed(1))+'% of recorded income.</p>' : '<p class="small">Savings rate is unavailable because no income was recorded in this period.</p>') + '</div>' : '') +
    (period === 'biweekly' ? '<div class="panel"><div class="section">Month-end runway</div><div class="muted">Simple run-rate estimate from recorded spending in days 1–14; not a bill-aware forecast</div><div class="metrics"><div class="metric"><div class="metric-label">Projected full-month expenses</div><div class="metric-value amber">'+esc(projectedMonthExpense===null?'Not enough data':money(projectedMonthExpense))+'</div></div><div class="metric"><div class="metric-label">Remaining planned spending targets</div><div class="metric-value">'+esc(money(remainingPlanned))+'</div></div></div><p class="small">Before treating remaining budget as available cash, subtract essential bills and commitments still due in the second half.</p></div>' : '') +
    (period === 'monthly' ? '<div class="panel"><div class="section">Three-month financial trend</div><div class="muted">Completed monthly totals from recorded transactions</div>' + monthlyTrend.map(m=>'<div class="line-row"><span class="line-name">'+esc(m.month)+'</span><span style="text-align:right">Income '+esc(money(m.income))+'<br>Expenses '+esc(money(m.expense))+'<br><b>Net '+esc(money(m.net))+'</b></span></div>').join('') + '</div><div class="panel"><div class="section">Debt position snapshot</div><div class="muted">Latest recorded balances; historical debt movement is not available in this report</div>' + (debtRows.length ? debtRows.map(d=>'<div class="line-row"><span class="line-name">'+esc(d.name||'Debt')+' · EMI '+esc(money(d.emi))+'</span><b>'+esc(money(d.balance))+'</b></div>').join('')+'<div class="line-row" style="font-weight:800"><span>Total outstanding · monthly EMI</span><b>'+esc(money(totalDebt))+' · '+esc(money(totalEmi))+'</b></div>' : '<p class="empty">No outstanding debt balances were included in the latest snapshot.</p>') + '</div>' : '') +
    '<div class="panel"><div class="section">Category-wise completion</div><div class="muted">Monthly target progress as of ' + esc(range.end) + ' · spending categories show budget used; savings categories show target funded</div>' + budgetHtml + '</div>' +
    transactionDetailsHtml +
    '<div class="panel"><div class="section good">What went well</div>' + bulletList(wins) + '</div>' +
    '<div class="panel"><div class="section amber">What needs a look</div>' + bulletList(review) + '</div>' +
    '<div class="panel"><div class="section">What should change</div>' + bulletList(changes) + '</div>' +
    historyNote + '<div class="small" style="text-align:center;padding:7px 5px 12px">Transfers are excluded from income and expense totals. Category progress is measured against saved monthly targets. Account balances are current snapshot balances, not historical period-end balances. FinTrack is a tracking aid, not regulated financial advice.</div>' +
    '</div></body></html>';

  recipients.forEach(recipient => MailApp.sendEmail({
    to: recipient, subject: 'FinTrack ' + title + ' — ' + range.start + ' to ' + range.end,
    htmlBody: html,
    body: title + '. Period ' + rangeText + '. Income ' + money(current.income) + ', expenses ' + money(current.expense) + ', net cash flow ' + money(current.net) + '. Comparison period ' + previousRange.start + ' to ' + previousRange.end + '.'
  }));
  Logger.log(period + ' compact report sent to ' + recipients.length + ' recipient(s). Period=' + rangeText + '; comparison=' + previousRange.start + ' to ' + previousRange.end + '; snapshotAgeHours=' + ageHours.toFixed(1));
}

function renderTransactionDetails_(snapshot, range, money) {
  const rows = (snapshot.historyRecords || [])
    .filter(r => r && r.date >= range.start && r.date <= range.end && (r.kind === 'expense' || r.kind === 'income'))
    .slice(-40).reverse();
  if (!rows.length) return '<div class="panel"><div class="section">Transaction details</div><p class="empty">No income or expense transactions were recorded in this reporting period.</p></div>';
  const content = rows.map(r => {
    const category = String(r.category || 'Uncategorised');
    const subcategory = String(r.subcategory ?? r.subCategory ?? r.sub_category ?? r.expenseSubcategory ?? r.expense_subcategory ?? '').trim();
    const note = String(r.note ?? r.description ?? r.notes ?? r.comment ?? r.comments ?? '').trim();
    const detail = 'Category: ' + category + ' · Subcategory: ' + (subcategory || 'Not saved on this transaction') + (note ? ' · Note: ' + note : '');
    const type = r.kind === 'income' ? 'Income' : 'Expense';
    return '<div class="line-row"><span class="line-name"><b>' + html_(r.date) + ' · ' + html_(type) + '</b><br><span class="muted">' + html_(detail) + '</span></span><b>' + html_(money(r.amount)) + '</b></div>';
  }).join('');
  return '<div class="panel"><div class="section">Transaction details</div><div class="muted">Latest ' + rows.length + ' records in this reporting period · category, subcategory and saved note</div>' + content + '</div>';
}

function getReportRange_(period, now, timeZone) {
  const tz = timeZone || Session.getScriptTimeZone();
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const shift = (key, days) => { const a=key.split('-').map(Number),d=new Date(Date.UTC(a[0],a[1]-1,a[2]+12)); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); };
  const monthShift = (key, months) => { const a=key.split('-').map(Number); return new Date(Date.UTC(a[0],a[1]-1+months,1,12)).toISOString().slice(0,7); };
  const p=today.split('-').map(Number),weekday=new Date(Date.UTC(p[0],p[1]-1,p[2]+12)).getUTCDay();
  if(period==='weekly'){const monday=shift(today,-((weekday+6)%7)),end=shift(monday,-1),start=shift(end,-6);return {start,end,monthKey:end.slice(0,7)};}
  if(period==='biweekly'){const start=today.slice(0,7)+'-01',end=today.slice(0,7)+'-14';return {start,end,monthKey:start.slice(0,7)};}
  const previousMonth=monthShift(today,-1),start=previousMonth+'-01',lastDay=new Date(Date.UTC(Number(previousMonth.slice(0,4)),Number(previousMonth.slice(5,7)),0,12)).getUTCDate(),end=previousMonth+'-'+String(lastDay).padStart(2,'0');
  return {start,end,monthKey:previousMonth};
}

function getPreviousReportRange_(period, current) {
  const shift=(key,days)=>{const a=key.split('-').map(Number),d=new Date(Date.UTC(a[0],a[1]-1,a[2]+12));d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
  const monthShift=(key,months)=>{const a=key.split('-').map(Number);return new Date(Date.UTC(a[0],a[1]-1+months,1,12)).toISOString().slice(0,7);};
  if(period==='biweekly'){const m=monthShift(current.start,-1);return {start:m+'-01',end:m+'-14'};}
  if(period==='monthly'){const m=monthShift(current.start,-1),last=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),0,12)).getUTCDate();return {start:m+'-01',end:m+'-'+String(last).padStart(2,'0')};}
  const end=shift(current.start,-1);return {start:shift(end,-6),end};
}

function summarizePeriod_(snapshot, start, end) {
  const rows = (snapshot.historyRecords || []).filter(r => r.date >= start && r.date <= end);
  const out = { income:0, expense:0, net:0, count:rows.length, categories:{}, categoryIncome:{} };
  rows.forEach(r => {
    const amount = Math.max(0, Number(r.amount) || 0), cat = String(r.category || 'Uncategorised');
    if (r.kind === 'income') { out.income += amount; out.categoryIncome[cat] = (out.categoryIncome[cat] || 0) + amount; }
    else if (r.kind === 'expense') { out.expense += amount; out.categories[cat] = (out.categories[cat] || 0) + amount; }
  });
  out.net = out.income - out.expense;
  return out;
}

function analyzeBudgets_(budgets, actuals) {
  const actualMap = actuals || {};
  return (budgets || []).map(b => {
    const key = String(b.category || '').trim().toLowerCase();
    const actual = Object.entries(actualMap).reduce((sum, entry) =>
      sum + (String(entry[0] || '').trim().toLowerCase() === key ? Number(entry[1]) || 0 : 0), 0);
    const planned = Number(b.planned || 0), required = Number(b.required || 0);
    const nature = String(b.nature || 'essential').toLowerCase();
    const isPositiveTarget = ['positive','saving','savings','goal'].indexOf(nature) >= 0;
    return { category:b.category, actual, planned, required, nature, isPositiveTarget,
      overPlanned:!isPositiveTarget && planned > 0 ? Math.max(0, actual - planned) : 0,
      remaining:planned > 0 ? Math.max(0, planned - actual) : 0 };
  });
}

function buildPeriodNarrative_(period, current, previous, changePct, budgets, snapshot, money, rangeText) {
  const sortedCats = Object.entries(current.categories).sort((a,b) => b[1]-a[1]);
  const top = sortedCats.slice(0,3);
  const over = budgets.filter(x => !x.isPositiveTarget && x.overPlanned > 0).sort((a,b) => b.overPlanned-a.overPlanned);
  const within = budgets.filter(x => !x.isPositiveTarget && x.planned > 0 && x.actual <= x.planned).sort((a,b) => (b.planned-b.actual)-(a.planned-a.actual));
  const goalsMet = budgets.filter(x => x.isPositiveTarget && x.planned > 0 && x.actual >= x.planned);
  const goalsBehind = budgets.filter(x => x.isPositiveTarget && x.planned > 0 && x.actual < x.planned);
  const good = [], pressure = [], actions = [];

  if (current.net > 0) good.push('Recorded income exceeded recorded expenses by ' + money(current.net) + '.');
  else if (current.net < 0) pressure.push('Recorded expenses exceeded recorded income by ' + money(Math.abs(current.net)) + '. Review whether this was a planned one-off or a recurring gap.');
  if (changePct != null && changePct < -1) good.push('Spending was ' + Math.abs(changePct).toFixed(1) + '% lower than the comparison period.');
  else if (changePct != null && changePct > 1) pressure.push('Spending was ' + changePct.toFixed(1) + '% higher than the comparison period. The increase is a signal to investigate, not proof of overspending.');
  if (within.length) good.push('Spending categories within their planned limits include ' + within.slice(0,3).map(x=>x.category).join(', ') + '.');
  if (goalsMet.length) good.push('Recorded savings / positive-target contributions have reached plan for ' + goalsMet.slice(0,3).map(x=>x.category).join(', ') + '.');
  if (over.length) over.forEach(x=>pressure.push(x.category + ' is ' + money(x.overPlanned) + ' above its saved planned amount.'));
  if (goalsBehind.length) pressure.push('Savings / positive-target contributions are currently below their planned level in ' + goalsBehind.slice(0,3).map(x=>x.category).join(', ') + '. Check the remaining time in the period before changing the target.');
  if (!good.length) good.push('There is not enough comparative evidence to call out a clear win yet. Keep recording consistently so the next review can identify a reliable pattern.');
  if (!pressure.length) pressure.push('No saved spending-budget overrun, savings-target shortfall or negative period cash flow was identified in the available records.');

  if (over.length) actions.push('Review ' + over[0].category + ' first. Check whether the excess is one-off, essential or avoidable before changing the budget.');
  if (goalsBehind.length) actions.push('Check whether the planned contribution to ' + goalsBehind[0].category + ' is still achievable after essential bills and cash reserves are protected.');
  if (current.net < 0) actions.push('Protect upcoming essential payments and avoid adding new discretionary commitments until the cash-flow gap is understood.');
  if (current.net > 0) actions.push('Decide how much of the ' + money(current.net) + ' positive net flow can be allocated to emergency savings, debt reduction or a named goal after upcoming bills are reserved.');
  if (top.length) actions.push('Keep visibility on the largest expense categories: ' + top.map(x=>x[0] + ' (' + money(x[1]) + ')').join(', ') + '. These are focus areas, not automatically problems.');
  if (!actions.length) actions.push('Keep the current plan, verify upcoming recurring payments and review again after the next complete reporting period.');

  if (period === 'weekly') {
    actions.unshift('For next week, set one practical spending guardrail for the largest controllable category and review it mid-week.');
  } else if (period === 'biweekly') {
    actions.unshift('For days 15 to month-end, compare remaining planned amounts with essential bills still due. Do not treat an unspent essential allowance as spare cash.');
  } else {
    actions.unshift('For the coming month, carry forward the categories that stayed within plan and adjust only the categories where the evidence shows a repeated mismatch.');
  }

  const list = arr => '<ul style="padding-left:19px;margin:7px 0">' + arr.map(x=>'<li class="item">'+html_(x)+'</li>').join('') + '</ul>';
  const storyTitle = period === 'weekly' ? 'How the week unfolded' : period === 'biweekly' ? 'Your first-half story' : 'What the month tells us';
  const story = '<div class="panel"><div class="section">' + html_(storyTitle) + '</div><p class="muted">Across ' + html_(rangeText) + ', FinTrack recorded ' + html_(money(current.income)) + ' in income and ' + html_(money(current.expense)) + ' in expenses. The resulting net cash flow was ' + html_(money(current.net)) + '. ' + (changePct == null ? 'There is not yet a complete comparison baseline.' : 'Compared with the preceding equivalent period, spending was ' + html_(Math.abs(changePct).toFixed(1) + '% ' + (changePct > 1 ? 'higher' : changePct < -1 ? 'lower' : 'broadly unchanged')) + '.') + '</p></div>';
  const working = '<div class="panel"><div class="section good">What worked</div>' + list(good) + '</div>';
  const pressureHtml = '<div class="panel"><div class="section warn">What did not go as planned</div>' + list(pressure) + '</div>';
  const actionsHtml = '<div class="panel"><div class="section">Where to focus next</div>' + list(actions) + '</div>';
  return { story, working, pressure:pressureHtml, actions:actionsHtml };
}

function renderDebtContext_(snapshot, money) {
  const debts = (snapshot.debtPosition || []).filter(d => Number(d.balance) > 0);
  if (!debts.length) return '<p class="muted">No active debt balances were included in this snapshot.</p>';
  return '<div class="muted">' + debts.slice(0,6).map(d =>
    '<div class="item"><b>' + html_(d.name) + '</b> · outstanding ' + html_(money(d.balance)) +
    (d.emi ? ' · EMI ' + html_(money(d.emi)) : '') +
    (d.rate ? ' · rate ' + html_(Number(d.rate).toFixed(2)) + '%' : ' · interest rate not recorded') + '</div>'
  ).join('') + '</div><p class="muted">The email summarises recorded balances; it does not assume that prepayment is optimal without checking liquidity, charges and loan terms.</p>';
}

function dateKey_(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}
function parseDateKey_(key) {
  const p = String(key).split('-').map(Number);
  return new Date(p[0], p[1]-1, p[2]);
}

function recreateDailyTrigger_(time) {
  deleteDailyTriggers_();
  const parts = time.split(':').map(Number);
  const hour = Math.max(0, Math.min(23, parts[0]));
  const minute = Math.max(0, Math.min(59, parts[1]));
  ScriptApp.newTrigger(FT_TRIGGER_HANDLER)
    .timeBased()
    .everyDays(1)
    .atHour(hour)
    .nearMinute(minute)
    .create();
}

function deleteDailyTriggers_() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === FT_TRIGGER_HANDLER) ScriptApp.deleteTrigger(t);
  });
}

function validEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}
function currencySymbol_(code) {
  return ({ INR: '₹', USD: '$', EUR: '€', GBP: '£' })[String(code || 'INR').toUpperCase()] || String(code || '') + ' ';
}
function html_(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}
function metricCell_(label, value) {
  return '<td style="width:25%;padding:12px;background:#f8fafc;border:1px solid #e2e8f0">' +
    '<div style="font-size:11px;color:#64748b">' + html_(label) + '</div>' +
    '<b style="display:block;font-size:17px;margin-top:6px">' + html_(value) + '</b></td>';
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}