/**
 * FinTrack Financial Intelligence Email Scheduler
 * v127.0 — one shared report pipeline for daily, weekly, biweekly and monthly emails.
 * Each email is a SINGLE inline KPI-dashboard image:
 *   1 high-spend category + subcategory alert   2 income / expense / net + trend graph
 *   3 account balances + consolidated total      4 category spending status vs plan
 *   5 deep dive: top 3 categories + subcategories 6 frequency-specific takeaways
 *
 * Compatibility: FT_REPORT_SECRET / FT_REPORT_CONFIG / FT_REPORT_SNAPSHOT / FT_REPORT_MULTI_* properties,
 * the doPost actions (publish, publishMulti, saveSchedules) and all payload shapes are unchanged,
 * so the FinTrack web app needs no change.
 *
 * Period definitions (same as the FinTrack Profile screen):
 *   daily    last 5 days ending today            weekly   previous completed Mon–Sun week (Mondays)
 *   biweekly days 1–14 of the month (on the 15th) monthly  previous completed calendar month (on the 1st)
 *
 * Set the Apps Script project time zone to Asia/Kolkata, then run installFinTrackV125Triggers() once.
 */
const FT_PROP_SECRET = 'FT_REPORT_SECRET';
const FT_PROP_CONFIG = 'FT_REPORT_CONFIG';
const FT_PROP_SNAPSHOT = 'FT_REPORT_SNAPSHOT';
const FT_TRIGGER_HANDLER = 'sendDailyFinTrackEmail';

// [ACTION_REQUIRED]: Update with your Google Slides template presentation ID
const FT_DASHBOARD_TEMPLATE_ID = '1LUVg9U08nHpCW0CAI3aHk-3a7SpCac7fn1hrylGiPYY';

// New isolated multi-period properties. Do not rename the v118 properties above.
const FT_PROP_MULTI_CONFIG = 'FT_REPORT_MULTI_CONFIG';
const FT_PROP_MULTI_META = 'FT_REPORT_MULTI_SNAPSHOT_META';
const FT_PROP_MULTI_PART_PREFIX = 'FT_REPORT_MULTI_SNAPSHOT_PART_';
const FT_PROP_PUBLISH_ACK = 'FT_REPORT_PUBLISH_ACK';
const FT_PROP_PUBLISH_ACK_PREFIX = 'FT_REPORT_PUBLISH_ACK_';


const FT_MULTI_MAX_BYTES = 450000;
const FT_MULTI_CHUNK_BYTES = 7000;

function normalizeSetupKey_(value) {
  return String(value || '').trim()
    .replace(/^FINTRACK_PRIVATE_KEY\s*=\s*/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();
}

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

function doGet(e) {
  const params=e&&e.parameter?e.parameter:{};
  if(params.action==='ack') {
    const requestId=String(params.requestId||'');
    const callback=String(params.callback||'');
    if(!requestId || !/^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
      return ContentService.createTextOutput('/* invalid acknowledgement request */').setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    const props=PropertiesService.getScriptProperties();
    const keyed=props.getProperty(FT_PROP_PUBLISH_ACK_PREFIX+requestId);
    const legacy=keyed?null:JSON.parse(props.getProperty(FT_PROP_PUBLISH_ACK)||'{}');
    const ack=keyed?JSON.parse(keyed):legacy;
    const result=ack&&ack.requestId===requestId?ack:{ok:false,pending:true,requestId,error:'Snapshot publication is still processing; retry the receipt check.'};
    return ContentService.createTextOutput(callback+'('+JSON.stringify(result)+');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(JSON.stringify({
    service:'FinTrack Financial Intelligence Email Scheduler',
    status:'ready',
    projectTimezone:Session.getScriptTimeZone(),
    reportTimezone:'Asia/Kolkata',
    version:'127.0',
    templateId:'FINTRACK_IMAGE_DASHBOARD_V127_0',
    renderer:'single-image-kpi-dashboard'
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let data={};
  try {
    const raw=e&&e.postData&&e.postData.contents?e.postData.contents:'';
    data=JSON.parse(raw||'{}');
    const props=PropertiesService.getScriptProperties();
    const expected=normalizeSetupKey_(props.getProperty(FT_PROP_SECRET));
    const supplied=normalizeSetupKey_(data.secret);
    if(!expected||!supplied||supplied!==expected) {
      if(data.requestId) recordPublishAck_(props,data,'',false,'Unauthorized: the setup key does not match this Apps Script deployment.');
      return json_({ok:false,error:'Unauthorized'});
    }
    if(data.action==='saveSchedules') return saveSchedulePreferences_(data,props);
    if(data.action==='publishMulti') return publishMultiSchedules_(data,props);
    if(data.action!=='publish') return json_({ok:false,error:'Unsupported action'});
    const recipients=Array.isArray(data.recipients)?[...new Set(data.recipients.map(x=>String(x).trim().toLowerCase()).filter(validEmail_))]:[];
    const enabled=data.enabled===true;
    if(enabled&&recipients.length===0) {
      recordPublishAck_(props,data,'publish',false,'No valid daily recipients are configured.');
      return json_({ok:false,error:'No valid recipients'});
    }
    const time=/^\d{2}:\d{2}$/.test(String(data.time||''))?String(data.time):'08:00';
    const config={enabled,recipients,time,updatedAt:new Date().toISOString()};
    props.setProperty(FT_PROP_CONFIG,JSON.stringify(config));
    if(enabled) {
      if(!data.snapshot||typeof data.snapshot!=='object') {
        recordPublishAck_(props,data,'publish',false,'Daily snapshot is missing.');
        return json_({ok:false,error:'Snapshot missing; submit the latest FinTrack snapshot again.'});
      }
      const incomingGeneratedAt=Date.parse(data.snapshot.generatedAt||'')||0;
      const existingDaily=JSON.parse(props.getProperty(FT_PROP_SNAPSHOT)||'{}');
      const existingGeneratedAt=Date.parse(existingDaily.generatedAt||'')||0;
      if(incomingGeneratedAt&&existingGeneratedAt&&incomingGeneratedAt<existingGeneratedAt) {
        const error='Stale daily snapshot rejected; a newer daily snapshot is already stored.';
        recordPublishAck_(props,data,'publish',false,error,data.snapshot);
        return json_({ok:false,error,storedGeneratedAt:existingDaily.generatedAt});
      }
      const snapshotText=JSON.stringify(data.snapshot);
      if(Utilities.newBlob(snapshotText,'application/json').getBytes().length>8500) {
        const error='Daily snapshot exceeds the 8.5 KB Script Properties limit.';
        recordPublishAck_(props,data,'publish',false,error,data.snapshot);
        return json_({ok:false,error});
      }
      props.setProperty(FT_PROP_SNAPSHOT,snapshotText);
      recreateDailyTrigger_(time);
    } else {
      deleteDailyTriggers_();
    }
    recordPublishAck_(props,data,'publish',true,'Daily snapshot and schedule configuration stored.',data.snapshot||{});
    return json_({ok:true,enabled,recipients:recipients.length,time});
  } catch(err) {
    if(data&&data.requestId) {
      try{recordPublishAck_(PropertiesService.getScriptProperties(),data,String(data.action||''),false,String(err&&err.message||err),data.snapshot||{});}catch(_){}
    }
    console.error(err);
    return json_({ok:false,error:String(err&&err.message||err)});
  }
}

function saveSchedulePreferences_(data,props) {
  const input=data.schedules&&typeof data.schedules==='object'?data.schedules:{};
  const allowed=['daily','weekly','biweekly','monthly'];
  const schedules={};
  allowed.forEach(key=>{
    const x=input[key]||{};
    const recipients=Array.isArray(x.recipients)?[...new Set(x.recipients.map(v=>String(v).trim().toLowerCase()).filter(validEmail_))]:[];
    const enabled=x.enabled===true;
    if(enabled&&!recipients.length)throw new Error('No valid recipients configured for '+key+'.');
    const time=/^\d{2}:\d{2}$/.test(String(x.time||''))?String(x.time):'08:00';
    schedules[key]={enabled,recipients,time};
  });
  const daily=schedules.daily;
  props.setProperty(FT_PROP_CONFIG,JSON.stringify({enabled:daily.enabled,recipients:daily.recipients,time:daily.time,updatedAt:new Date().toISOString()}));
  const multi={weekly:schedules.weekly,biweekly:schedules.biweekly,monthly:schedules.monthly};
  props.setProperty(FT_PROP_MULTI_CONFIG,JSON.stringify({schedules:multi,updatedAt:new Date().toISOString()}));
  if(daily.enabled)recreateDailyTrigger_(daily.time);else deleteDailyTriggers_();
  recreateMultiTriggers_(multi);
  recordPublishAck_(props,data,'saveSchedules',true,'Schedule preferences saved and triggers updated.',{});
  return json_({ok:true,action:'saveSchedules',schedules:Object.keys(schedules).filter(k=>schedules[k].enabled)});
}

function recordPublishAck_(props,data,action,ok,message,snapshot,storedBytes) {
  const snap=snapshot||{};
  const ack={
    ok:!!ok,requestId:String(data&&data.requestId||''),action:String(action||data&&data.action||''),
    generatedAt:String(snap.generatedAt||''),transactionCount:Array.isArray(snap.historyRecords)?snap.historyRecords.length:(Array.isArray(snap.transactionDetails)?snap.transactionDetails.length:0),
    storedBytes:Number(storedBytes)||0,updatedAt:new Date().toISOString(),error:ok?'':String(message||'')
  };
  if(ack.requestId) {
    const requestKey=FT_PROP_PUBLISH_ACK_PREFIX+ack.requestId;
    props.setProperty(requestKey,JSON.stringify(ack));
    props.setProperty(FT_PROP_PUBLISH_ACK,JSON.stringify(ack));
    const all=props.getProperties(),cutoff=Date.now()-48*60*60*1000;
    Object.keys(all).forEach(key=>{
      if(key.indexOf(FT_PROP_PUBLISH_ACK_PREFIX)!==0||key===requestKey)return;
      try{const old=JSON.parse(all[key]);if(!old.updatedAt||Date.parse(old.updatedAt)<cutoff)props.deleteProperty(key);}catch(_){props.deleteProperty(key);}
    });
  }
  return ack;
}


function accountIcon_(name) {
  const n = String(name || '').toLowerCase();
  if (/cash|wallet/.test(n)) return ['👛','#7c3aed','#f5f3ff'];
  if (/saving|deposit|fd|fixed/.test(n)) return ['🏦','#0f766e','#ccfbf1'];
  if (/credit|card/.test(n)) return ['💳','#2563eb','#dbeafe'];
  if (/investment|broker|stock|mutual/.test(n)) return ['📈','#047857','#d1fae5'];
  if (/loan|debt/.test(n)) return ['🧾','#b45309','#fef3c7'];
  return ['💰','#475569','#f1f5f9'];
}
function categoryIcon_(name) {
  const n = String(name || '').toLowerCase();
  if (/shop|cloth|fashion|beauty/.test(n)) return ['🛍️','#db2777'];
  if (/education|school|course|tuition/.test(n)) return ['🎓','#2563eb'];
  if (/food|dining|grocery/.test(n)) return ['🍽️','#ea580c'];
  if (/transport|fuel|travel|vehicle/.test(n)) return ['🚗','#0d9488'];
  if (/bill|utilit|electric|internet|phone/.test(n)) return ['💡','#d97706'];
  if (/health|medical|pharma/.test(n)) return ['🩺','#dc2626'];
  if (/rent|home|household/.test(n)) return ['🏠','#7c3aed'];
  if (/entertain|game|hobby/.test(n)) return ['🎮','#9333ea'];
  if (/saving|goal|investment/.test(n)) return ['🎯','#059669'];
  return ['📌','#64748b'];
}

function assertFinTrackTimezone_(snapshot) {
  const projectTimezone = Session.getScriptTimeZone();
  if (projectTimezone !== 'Asia/Kolkata') {
    throw new Error('Email not sent: Apps Script project timezone is ' + projectTimezone + '. Set Project Settings > Time zone to Asia/Kolkata (GMT+05:30) so report periods and timestamps match FinTrack IST.');
  }
  const snapshotTimezone = String(snapshot && snapshot.reportTimezone || '');
  if (snapshotTimezone && snapshotTimezone !== 'Asia/Kolkata') {
    throw new Error('Email not sent: this snapshot uses ' + snapshotTimezone + ' but the report scheduler is configured for Asia/Kolkata. Select IST in FinTrack and publish a fresh snapshot.');
  }
}

function publishMultiSchedules_(data, props) {
  const incomingGeneratedAt = Date.parse(data.snapshot && data.snapshot.generatedAt || '') || 0;
  const existingMeta = JSON.parse(props.getProperty(FT_PROP_MULTI_META) || '{}');
  const existingGeneratedAt = Date.parse(existingMeta.generatedAt || '') || 0;
  if (incomingGeneratedAt && existingGeneratedAt && incomingGeneratedAt < existingGeneratedAt) {
    const error='Stale snapshot rejected; a newer report snapshot is already stored.';
    Logger.log('Rejected stale multi snapshot. Incoming=' + new Date(incomingGeneratedAt).toISOString() + '; stored=' + new Date(existingGeneratedAt).toISOString());
    recordPublishAck_(props,data,'publishMulti',false,error,data.snapshot||{});
    return json_({ ok:false, error, storedGeneratedAt:existingMeta.generatedAt });
  }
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
  // Compress before splitting. Script Properties have a 500 KB project-wide quota;
  // storing the uncompressed JSON caused large but otherwise valid portfolios to be rejected.
  const gzipBlob = Utilities.gzip(Utilities.newBlob(snapshotText, 'application/json', 'fintrack-history.json'));
  const compressedBase64 = Utilities.base64Encode(gzipBlob.getBytes());
  const bytes = Utilities.newBlob(compressedBase64, 'text/plain').getBytes().length;
  if (bytes > FT_MULTI_MAX_BYTES) throw new Error('Compressed historical snapshot is too large (' + bytes + ' bytes); storage was not changed.');

  // Store compressed history in byte-safe Script Property chunks.
  const chunks = splitUtf8Chunks_(compressedBase64, FT_MULTI_CHUNK_BYTES);
  const allProps = props.getProperties();
  Object.keys(allProps).forEach(k => {
    if (k.indexOf(FT_PROP_MULTI_PART_PREFIX) === 0) props.deleteProperty(k);
  });
  const partProps = {};
  chunks.forEach((chunk, i) => { partProps[FT_PROP_MULTI_PART_PREFIX + i] = chunk; });
  props.setProperties(partProps, false);
  props.setProperty(FT_PROP_MULTI_META, JSON.stringify({
    parts: chunks.length, bytes, originalBytes: Utilities.newBlob(snapshotText, 'application/json').getBytes().length,
    encoding: 'gzip-base64', generatedAt: data.snapshot.generatedAt || '',
    updatedAt: new Date().toISOString(), historyTruncated: !!data.snapshot.historyTruncated
  }));
  props.setProperty(FT_PROP_MULTI_CONFIG, JSON.stringify({
    schedules, updatedAt: new Date().toISOString()
  }));
  recreateMultiTriggers_(schedules);
  recordPublishAck_(props,data,'publishMulti',true,'Historical snapshot stored successfully.',data.snapshot,bytes);
  return json_({
    ok: true, action: 'publishMulti',
    enabled: allowed.filter(k => schedules[k].enabled),
    snapshotBytes: bytes, snapshotParts: chunks.length,
    transactionCount: (data.snapshot.historyRecords || []).length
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
  if (meta.encoding === 'gzip-base64') {
    const compressedBytes = Utilities.base64Decode(text);
    text = Utilities.ungzip(Utilities.newBlob(compressedBytes, 'application/gzip')).getDataAsString('UTF-8');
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
    // Apps Script ClockTriggerBuilder has no everyMonths() method.
    // Weekly and biweekly are week-based schedules; monthly uses onMonthDay().
    // Explicit timezone keeps trigger execution aligned with the FinTrack settings.
    const builder = ScriptApp.newTrigger(handlers[key]).timeBased().inTimezone('Asia/Kolkata');
    if (key === 'weekly') {
      builder.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).nearMinute(minute).create();
    } else if (key === 'biweekly') {
      // Mid-month review of days 1-14, delivered on the 15th (matches the FinTrack Profile screen).
      builder.onMonthDay(15).atHour(hour).nearMinute(minute).create();
    } else if (key === 'monthly') {
      // Monthly cadence: first day of each month.
      builder.onMonthDay(1).atHour(hour).nearMinute(minute).create();
    }
  });
}

/* ==========================================================================
 * V127 REPORT ENGINE — one pipeline for daily, weekly, biweekly and monthly.
 *
 * Period definitions (these match the FinTrack Profile screen):
 *   daily     last 5 days ending today              vs the 5 days before
 *   weekly    previous completed Mon–Sun week       vs the week before      (sent Monday)
 *   biweekly  days 1–14 of the month                vs days 1–14 last month (sent on the 15th)
 *   monthly   previous completed calendar month     vs the month before     (sent on the 1st)
 *
 * Every report is ONE inline PNG built in this order:
 *   1 alert (high-spend category + subcategory)   4 category spending status
 *   2 income / expense / net + trend graph        5 deep dive: top 3 categories + top subcategories
 *   3 every account + consolidated balance        6 frequency-specific takeaways
 * ========================================================================== */

const FT_TZ = 'Asia/Kolkata';
const FT_PROP_LASTSENT_PREFIX = 'FT_REPORT_LASTSENT_';
const FT_DUPLICATE_GUARD_MS = 18 * 3600 * 1000;
const FT_NO_SUB = '(No subcategory recorded)';
const FT_SPIKE_PCT = 30;          // a subcategory must be up at least this % vs the prior period...
const FT_SPIKE_MIN_SHARE = 0.02;  // ...and the rise must be at least this share of total period spend.
const FT_STALE_HOURS = { daily: 36, weekly: 72, biweekly: 96, monthly: 96 };

function sendDailyFinTrackEmail(e)    { runFinTrackReport_('daily', e); }
function sendWeeklyFinTrackEmail(e)   { runFinTrackReport_('weekly', e); }
function sendBiweeklyFinTrackEmail(e) { runFinTrackReport_('biweekly', e); }
function sendMonthlyFinTrackEmail(e)  { runFinTrackReport_('monthly', e); }

/* ---------- date helpers (all keys are yyyy-MM-dd in IST) ---------- */
function ftAddDays_(key, n) { const d = parseDateKey_(key); d.setDate(d.getDate() + n); return dateKey_(d); }
function ftDow_(key) { return parseDateKey_(key).getDay(); }
function ftMonthStart_(monthKey, offset) {
  const p = String(monthKey).split('-').map(Number);
  return dateKey_(new Date(p[0], p[1] - 1 + (offset || 0), 1));
}
function ftMonthEnd_(monthStartKey) {
  const d = parseDateKey_(monthStartKey);
  return dateKey_(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}
function ftFmtDate_(key, pattern) { return Utilities.formatDate(parseDateKey_(key), FT_TZ, pattern || 'd MMM yyyy'); }
function ftPct_(cur, prior) { return prior > 0 ? (cur - prior) / prior * 100 : null; }
function ftArrow_(pct) { return pct === null ? '' : (pct > 0.5 ? '↑ ' : pct < -0.5 ? '↓ ' : '→ ') + Math.abs(Math.round(pct)) + '%'; }

function getReportRanges_(period, today) {
  const r = { period: period, buckets: [] };
  const dow = ftDow_(today);
  if (period === 'daily') {
    r.end = today; r.start = ftAddDays_(r.end, -4);
    r.prevEnd = ftAddDays_(r.start, -1); r.prevStart = ftAddDays_(r.prevEnd, -4);
    for (let i = 6; i >= 0; i--) { const k = ftAddDays_(r.end, -i); r.buckets.push({ label: ftFmtDate_(k, 'd MMM'), start: k, end: k }); }
    r.title = 'Daily Financial Brief'; r.rangeLabel = 'Last 5 days · ' + ftFmtDate_(r.start, 'd MMM') + ' – ' + ftFmtDate_(r.end);
    r.comparisonLabel = 'prior 5 days'; r.trendTitle = 'INCOME VS SPENT · LAST 7 DAYS';
  } else if (period === 'weekly') {
    r.end = ftAddDays_(today, -(((dow + 6) % 7) + 1));         // most recent completed Sunday
    r.start = ftAddDays_(r.end, -6);
    r.prevEnd = ftAddDays_(r.start, -1); r.prevStart = ftAddDays_(r.prevEnd, -6);
    for (let i = 5; i >= 0; i--) { const s = ftAddDays_(r.start, -7 * i); r.buckets.push({ label: ftFmtDate_(s, 'd MMM'), start: s, end: ftAddDays_(s, 6) }); }
    r.title = 'Weekly Financial Review'; r.rangeLabel = 'Mon ' + ftFmtDate_(r.start, 'd MMM') + ' – Sun ' + ftFmtDate_(r.end);
    r.comparisonLabel = 'previous week'; r.trendTitle = 'INCOME VS SPENT · LAST 6 WEEKS';
  } else if (period === 'biweekly') {
    const thisMonth = today.slice(0, 7);
    const mKey = Number(today.slice(8, 10)) >= 15 ? thisMonth : ftMonthStart_(thisMonth, -1).slice(0, 7);
    r.start = mKey + '-01'; r.end = mKey + '-14';
    const pKey = ftMonthStart_(mKey, -1).slice(0, 7);
    r.prevStart = pKey + '-01'; r.prevEnd = pKey + '-14';
    for (let i = 3; i >= 0; i--) { const ms = ftMonthStart_(mKey, -i); r.buckets.push({ label: ftFmtDate_(ms, 'MMM') + ' 1–14', start: ms, end: ms.slice(0, 8) + '14' }); }
    r.title = 'Mid-Month Financial Review'; r.rangeLabel = 'Days 1–14 · ' + ftFmtDate_(r.start, 'd MMM') + ' – ' + ftFmtDate_(r.end);
    r.comparisonLabel = 'days 1–14 last month'; r.trendTitle = 'INCOME VS SPENT · DAYS 1–14, LAST 4 MONTHS';
  } else {
    const thisMonth = today.slice(0, 7);
    r.start = ftMonthStart_(thisMonth, -1); r.end = ftMonthEnd_(r.start);
    r.prevStart = ftMonthStart_(r.start.slice(0, 7), -1); r.prevEnd = ftMonthEnd_(r.prevStart);
    for (let i = 5; i >= 0; i--) { const ms = ftMonthStart_(r.start.slice(0, 7), -i); r.buckets.push({ label: ftFmtDate_(ms, 'MMM yy'), start: ms, end: ftMonthEnd_(ms) }); }
    r.title = 'Monthly Financial Review'; r.rangeLabel = ftFmtDate_(r.start, 'MMMM yyyy') + ' · ' + ftFmtDate_(r.start, 'd MMM') + ' – ' + ftFmtDate_(r.end);
    r.comparisonLabel = 'previous month'; r.trendTitle = 'INCOME VS SPENT · LAST 6 MONTHS';
  }
  r.monthKey = r.end.slice(0, 7);   // budget month the category status is measured against
  return r;
}

/* ---------- snapshot loading ---------- */
function loadDailySnapshot_(props) {
  const text = props.getProperty(FT_PROP_SNAPSHOT);
  if (!text) throw new Error('No FinTrack snapshot has been received yet.');
  const legacy = JSON.parse(text);
  try {
    const multi = loadMultiSnapshot_().snapshot;
    if (Array.isArray(multi.historyRecords) && multi.historyRecords.length) {
      const a = Date.parse(legacy.generatedAt || '') || 0, b = Date.parse(multi.generatedAt || '') || 0;
      // Both POSTs are built from one in-memory snapshot; a mismatch means the history publish failed.
      if (a && b && Math.abs(a - b) <= 120000) {
        return Object.assign({}, multi, legacy, { historyRecords: multi.historyRecords, historyTruncated: !!multi.historyTruncated, generatedAt: legacy.generatedAt });
      }
      Logger.log('Daily report: history snapshot (' + multi.generatedAt + ') does not match daily snapshot (' + legacy.generatedAt + '); using recent transaction details only.');
    }
  } catch (err) {
    Logger.log('Daily report: multi-frequency history unavailable; using the daily snapshot only. ' + String(err && err.message || err));
  }
  return Object.assign({}, legacy, { historyRecords: [] });
}

function ftHistoryBounds_(snapshot) {
  const rows = (Array.isArray(snapshot.historyRecords) && snapshot.historyRecords.length) ? snapshot.historyRecords : (snapshot.transactionDetails || []);
  let earliest = '', latest = '';
  rows.forEach(r => { const k = recordDateKey_(r); if (!k) return; if (!earliest || k < earliest) earliest = k; if (!latest || k > latest) latest = k; });
  return { earliest: earliest, latest: latest, count: rows.length };
}

/* ---------- category status (monthly plan vs month-to-date actual) ---------- */
function buildCategoryRows_(snapshot, spendToDate, monthKey, useSnapshotActuals) {
  const entry = (snapshot.budgetHistory || []).find(x => x.month === monthKey);
  let budgets = entry && Array.isArray(entry.categories) ? entry.categories
    : (snapshot.month === monthKey && Array.isArray(snapshot.categories) ? snapshot.categories : []);
  let carriedFrom = '';
  if (!budgets.length) {
    // The new month has no plan in the snapshot yet (e.g. snapshot published before the 1st): reuse the latest earlier plan.
    const earlier = (snapshot.budgetHistory || []).filter(x => x && x.month && x.month < monthKey && Array.isArray(x.categories) && x.categories.length)
      .sort((a, b) => String(b.month).localeCompare(String(a.month)))[0];
    if (earlier) { budgets = earlier.categories; carriedFrom = earlier.month; useSnapshotActuals = false; }
  }
  const rows = new Map();
  const get = name => {
    const label = String(name || 'Uncategorised').trim() || 'Uncategorised', key = label.toLowerCase();
    if (!rows.has(key)) rows.set(key, { category: label, actual: 0, planned: 0, required: 0, nature: 'flexible', positive: false, hasBudget: false });
    return rows.get(key);
  };
  budgets.forEach(b => {
    const row = get(b.category);
    row.planned += Math.max(0, Number(b.planned) || 0);
    row.required += Math.max(0, Number(b.required) || 0);
    row.nature = String(b.nature || 'essential').toLowerCase();
    row.positive = ['positive', 'saving', 'savings', 'goal'].indexOf(row.nature) >= 0;
    row.hasBudget = true;
    if (useSnapshotActuals) row.actual += Math.max(0, Number(b.actual) || 0);
  });
  if (!useSnapshotActuals) Object.keys(spendToDate.categories || {}).forEach(cat => { get(cat).actual += Number(spendToDate.categories[cat]) || 0; });
  const out = [];
  rows.forEach(row => {
    row.target = row.planned || row.required;
    row.pct = row.target > 0 ? row.actual / row.target * 100 : null;
    if (row.actual > 0 || row.target > 0) out.push(row);
  });
  out.sort((a, b) => {
    const rank = r => r.pct === null ? -1 : (r.positive ? 0 : r.pct);
    return rank(b) - rank(a) || b.actual - a.actual;
  });
  out.carriedFrom = carriedFrom;
  return out;
}

/* ---------- alert (1): high-spend category + subcategory ---------- */
function buildAlert_(m) {
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null;
  const lines = []; let level = 0;                  // 0 green, 1 amber, 2 red
  const bump = n => { if (n > level) level = n; };
  const spendRows = m.categoryRows.filter(c => !c.positive && c.target > 0);

  // Category line
  const over = spendRows.filter(c => c.actual > c.target).sort((a, b) => (b.actual - b.target) - (a.actual - a.target));
  const near = spendRows.filter(c => c.pct >= 85 && c.actual <= c.target).sort((a, b) => b.pct - a.pct);
  const topCat = Object.entries(cur.categories).sort((a, b) => b[1] - a[1])[0];
  if (over.length) {
    const c = over[0]; bump(2);
    lines.push({ tag: 'CATEGORY', text: c.category + ' is over its monthly plan by ' + money(c.actual - c.target) + ' (' + Math.round(c.pct) + '% of ' + money(c.target) + ' used)' + (over.length > 1 ? ' · +' + (over.length - 1) + ' more over plan' : '') });
  } else if (near.length) {
    const c = near[0]; bump(1);
    lines.push({ tag: 'CATEGORY', text: c.category + ' has used ' + Math.round(c.pct) + '% of its monthly plan — ' + money(c.target - c.actual) + ' left' });
  } else if (topCat) {
    const share = cur.expense > 0 ? Math.round(topCat[1] / cur.expense * 100) : 0;
    const d = prev ? ftPct_(topCat[1], Number((prev.categories || {})[topCat[0]]) || 0) : null;
    lines.push({ tag: 'CATEGORY', text: 'Top spend: ' + topCat[0] + ' ' + money(topCat[1]) + ' (' + share + '% of expenses' + (d !== null ? ', ' + ftArrow_(d) + ' vs ' + m.ranges.comparisonLabel : '') + ')' });
  }

  // Subcategory line — biggest rise (or new heavy item) vs the prior period
  const subs = [];
  Object.keys(cur.subcategories || {}).forEach(ck => {
    Object.keys(cur.subcategories[ck]).forEach(sn => {
      if (sn === FT_NO_SUB) return;
      const amt = cur.subcategories[ck][sn], before = prev ? Number((((prev.subcategories || {})[ck] || {})[sn])) || 0 : null;
      subs.push({ ck: ck, name: sn, amt: amt, before: before, catName: m.catLabel(ck) });
    });
  });
  const minRise = cur.expense * FT_SPIKE_MIN_SHARE;
  const spikes = subs.filter(s => s.before !== null && s.before > 0 && s.amt - s.before >= minRise && (s.amt - s.before) / s.before * 100 >= FT_SPIKE_PCT)
    .sort((a, b) => (b.amt - b.before) - (a.amt - a.before));
  const fresh = subs.filter(s => s.before === 0 && cur.expense > 0 && s.amt / cur.expense >= 0.08).sort((a, b) => b.amt - a.amt);
  if (spikes.length) {
    const s = spikes[0]; bump(1);
    lines.push({ tag: 'SUBCATEGORY', text: s.name + ' (' + s.catName + ') is ' + ftArrow_(ftPct_(s.amt, s.before)) + ' vs ' + m.ranges.comparisonLabel + ': ' + money(s.amt) + ' against ' + money(s.before) });
  } else if (fresh.length) {
    const s = fresh[0]; bump(1);
    lines.push({ tag: 'SUBCATEGORY', text: s.name + ' (' + s.catName + ') is new this period at ' + money(s.amt) + ' (' + Math.round(s.amt / cur.expense * 100) + '% of expenses)' });
  } else {
    const top = subs.slice().sort((a, b) => b.amt - a.amt)[0];
    if (top) lines.push({ tag: 'SUBCATEGORY', text: 'Top subcategory: ' + top.name + ' (' + top.catName + ') ' + money(top.amt) + ' — no sharp rise vs ' + m.ranges.comparisonLabel });
    else if (cur.expense > 0) lines.push({ tag: 'SUBCATEGORY', text: 'No subcategories recorded this period — add them in FinTrack for subcategory alerts' });
  }

  // Short windows (daily/weekly) often hold no salary, so a deficit there is judged on month-to-date instead.
  const short = m.ranges.period === 'daily' || m.ranges.period === 'weekly', flow = short ? m.mtd : cur;
  if (flow.net < 0 && (flow.income > 0 || !short)) {
    bump(2); lines.push({ tag: 'CASH FLOW', text: (short ? 'Month-to-date expenses exceed income by ' : 'Expenses exceed income by ') + money(-flow.net) + (short ? '' : ' this period') });
  }
  if (m.stale) {
    bump(1);
    lines.unshift({ tag: 'DATA', text: 'Snapshot is from ' + m.generatedLabel + ' (' + Math.round(m.ageHours) + ' h old). Entries made after that are NOT in this report — open FinTrack to refresh.' });
  }

  const tones = [
    { badge: '✅ ON TRACK', bg: '#ecfdf5', border: '#6ee7b7', accent: '#059669', fg: '#065f46', body: '#064e3b' },
    { badge: '⚠️ WATCH CLOSELY', bg: '#fffbeb', border: '#fcd34d', accent: '#d97706', fg: '#92400e', body: '#78350f' },
    { badge: '⛔ ACTION REQUIRED', bg: '#fef2f2', border: '#fca5a5', accent: '#dc2626', fg: '#991b1b', body: '#7f1d1d' }
  ];
  if (!lines.length) lines.push({ tag: 'SUMMARY', text: 'No expenses recorded in this period.' });
  return Object.assign({ lines: lines.slice(0, 4) }, tones[level]);
}

/* ---------- deep dive (5) ---------- */
function buildDeepDive_(m) {
  const cur = m.current, prev = m.previousValid ? m.previous : null;
  return Object.entries(cur.categories).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => {
    const name = e[0], amt = e[1], key = name.trim().toLowerCase();
    const all = Object.entries((cur.subcategories || {})[key] || {}).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const subs = all.slice(0, 4).map(x => {
      const before = prev ? Number((((prev.subcategories || {})[key] || {})[x[0]])) || 0 : null;
      const notes = Object.entries(((((cur.subcategoryCommentDetails || {})[key] || {})[x[0]]) || {}))
        .sort((a, b) => (Number(b[1] && b[1].amount) || 0) - (Number(a[1] && a[1].amount) || 0));
      return { name: x[0] === FT_NO_SUB ? 'No subcategory' : x[0], amount: x[1], share: amt > 0 ? x[1] / amt * 100 : 0,
        deltaPct: before !== null && before > 0 ? ftPct_(x[1], before) : null, isNew: before === 0, note: notes.length ? notes[0][0] : '' };
    });
    const rest = all.slice(4);
    return { name: name, amount: amt, share: cur.expense > 0 ? amt / cur.expense * 100 : 0,
      deltaPct: prev ? ftPct_(amt, Number((prev.categories || {})[name]) || 0) : null, isNew: !!prev && !(Number((prev.categories || {})[name]) > 0),
      subs: subs, otherAmount: rest.reduce((s, x) => s + x[1], 0), otherCount: rest.length };
  });
}

/* ---------- takeaways (6): advice differs by frequency ---------- */
function buildTakeaways_(m) {
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null, p = m.ranges.period;
  const out = [];
  const spendRows = m.categoryRows.filter(c => !c.positive && c.target > 0);
  const planTotal = spendRows.reduce((s, c) => s + c.target, 0), planUsed = spendRows.reduce((s, c) => s + c.actual, 0);
  const monthEnd = ftMonthEnd_(m.ranges.monthKey + '-01'), dim = Number(monthEnd.slice(8, 10));
  const savingsRate = cur.income > 0 ? cur.net / cur.income * 100 : null;
  const expDelta = prev ? ftPct_(cur.expense, prev.expense) : null;
  const over = spendRows.filter(c => c.actual > c.target).sort((a, b) => b.pct - a.pct);
  const controllable = Object.entries(cur.categories).filter(e => {
    const row = m.categoryRows.find(r => r.category.toLowerCase() === e[0].trim().toLowerCase());
    return !(row && (row.positive || row.nature === 'essential'));
  }).sort((a, b) => b[1] - a[1])[0];
  const bills = (m.snapshot.recurringReview || []).filter(r => r && r.name).sort((a, b) => String(a.due).localeCompare(String(b.due))).slice(0, 2);
  const billText = bills.length ? bills.map(r => r.name + ' ' + money(r.amount) + ' (' + ftFmtDate_(String(r.due), 'd MMM') + ')').join(', ') : '';
  const emiCheck = (m.snapshot.debtReview || []).slice(0, 2).map(d => d.name).join(', ');
  const shortWin = p === 'daily' || p === 'weekly';
  const mtdText = (m.mtd.income > 0 || m.mtd.expense > 0) ? ' Month-to-date: income ' + money(m.mtd.income) + ', expenses ' + money(m.mtd.expense) + ', net ' + money(m.mtd.net) + '.' : '';
  const cashLine = (cur.income === 0 && cur.expense === 0)
    ? 'No transactions are recorded in this period' + (m.stale ? ' — the snapshot is out of date, so recent entries may be missing.' : '.') + mtdText
    : (shortWin && !(cur.income > 0))
    ? 'No income was recorded in this window; spending was ' + money(cur.expense) + '.' + mtdText
    : cur.net < 0
    ? 'Spending ran ' + money(-cur.net) + ' ahead of income' + (expDelta !== null ? ' (expenses ' + ftArrow_(expDelta) + ' vs ' + m.ranges.comparisonLabel + ')' : '') + '. Find the one-off vs the recurring part before it repeats.'
    : 'Income covered spending with ' + money(cur.net) + ' to spare' + (savingsRate !== null ? ' (' + Math.round(savingsRate) + '% of income)' : '') + (expDelta !== null ? '; expenses ' + ftArrow_(expDelta) + ' vs ' + m.ranges.comparisonLabel : '') + '.';

  if (p === 'daily') {
    out.push(cashLine);
    const day = Number(m.today.slice(8, 10)), left = dim - day + 1, remaining = planTotal - planUsed;
    if (planTotal > 0) out.push(remaining > 0
      ? 'Month is ' + Math.round(day / dim * 100) + '% through and ' + Math.round(planUsed / planTotal * 100) + '% of planned spending is used. To stay in plan, average about ' + money(remaining / left) + ' a day for the next ' + left + ' days.'
      : 'Planned spending for the month is already fully used. Hold all non-essential purchases and review the plan.');
    if (over.length) out.push('Over plan today: ' + over.slice(0, 2).map(c => c.category + ' (' + Math.round(c.pct) + '%)').join(', ') + '. Pause avoidable spend there first.');
    else if (controllable) out.push('Watch ' + controllable[0] + ': ' + money(controllable[1]) + ' in the last 5 days is your largest flexible spend.');
    if (billText) out.push('Due soon: ' + billText + '. Keep enough in the paying account.');
    if (emiCheck) out.push('EMI check: no matching payment recorded this month for ' + emiCheck + ' — confirm in FinTrack.');
  } else if (p === 'weekly') {
    out.push(cashLine);
    if (controllable) {
      const hist = m.trend.slice(-4).map(b => Number((b.categories || {})[controllable[0]]) || 0);
      const avg = hist.reduce((s, x) => s + x, 0) / Math.max(1, hist.length);
      out.push('Set a guardrail for ' + controllable[0] + ': ' + money(controllable[1]) + ' last week against a ' + hist.length + '-week average of ' + money(avg) + '. Aim for about ' + money(Math.min(avg, controllable[1])) + ' next week.');
    }
    if (over.length) out.push(over.slice(0, 2).map(c => c.category + ' has used ' + Math.round(c.pct) + '% of its monthly plan').join('; ') + '. Slow it down for the rest of the month.');
    else if (planTotal > 0) out.push(Math.round(planUsed / planTotal * 100) + '% of this month’s planned spending is used with ' + (dim - Number(m.ranges.end.slice(8, 10))) + ' days left in the month.');
    if (cur.net > 0) out.push('Before the week’s bills land, move part of the ' + money(cur.net) + ' surplus (for example half, ' + money(cur.net / 2) + ') to a named goal or loan prepayment.');
    if (billText) out.push('Bills due in the next 7 days: ' + billText + '.');
  } else if (p === 'biweekly') {
    out.push(cashLine);
    if (cur.expense > 0) {
      const pace = cur.expense / 14 * dim;
      out.push('At the first-half pace, full-month spending reaches about ' + money(pace) + (planTotal > 0 ? ' against a plan of ' + money(planTotal) + (pace > planTotal ? ' — ' + money(pace - planTotal) + ' too high' : ' — on course') : '') + '. This is a run-rate, not a bill-aware forecast.');
    }
    const remaining = planTotal - planUsed, left = dim - 14;
    if (planTotal > 0) out.push(remaining > 0 ? 'For days 15–' + dim + ', ' + money(remaining) + ' of plan remains: about ' + money(remaining / left) + ' a day, before reserving essential bills.' : 'The month’s plan is already used up at the halfway point — hold non-essential spending until month end.');
    const early = spendRows.filter(c => c.nature !== 'essential' && c.pct >= 60 && c.actual <= c.target).sort((a, b) => b.pct - a.pct).slice(0, 2);
    if (over.length || early.length) out.push([].concat(over.slice(0, 2).map(c => c.category + ' is already over plan'), early.map(c => c.category + ' is at ' + Math.round(c.pct) + '% by mid-month')).join('; ') + '.');
    if (billText) out.push('Upcoming bills: ' + billText + '. Reserve these before treating unspent allowance as available.');
    if (emiCheck) out.push('EMI check: no matching payment recorded this month for ' + emiCheck + '.');
  } else {
    out.push(cashLine);
    const rates = m.trend.filter(b => !b.missing && b.income > 0).map(b => b.net / b.income * 100);
    if (rates.length >= 2) {
      const avg = rates.reduce((s, x) => s + x, 0) / rates.length;
      out.push('Savings rate was ' + (savingsRate === null ? 'n/a' : Math.round(savingsRate) + '%') + ' this month against a ' + rates.length + '-month average of ' + Math.round(avg) + '%' + (savingsRate !== null && savingsRate < avg - 5 ? ' — below your usual level.' : '.'));
    }
    if (m.repeatOverruns.length) out.push('Repeat overruns (over plan in 2+ of the last 3 months): ' + m.repeatOverruns.slice(0, 3).join(', ') + '. Either cut the spend or raise the plan — a plan that never holds stops being useful.');
    else if (over.length) out.push(over.slice(0, 2).map(c => c.category + ' finished at ' + Math.round(c.pct) + '% of plan').join('; ') + '. Check if this was a one-off before changing the plan.');
    else if (planTotal > 0) out.push('Every planned category finished within plan (' + Math.round(planUsed / planTotal * 100) + '% of ' + money(planTotal) + ' used). Carry the plan forward.');
    const debts = (m.snapshot.debtPosition || []).filter(d => Number(d.balance) > 0), emi = debts.reduce((s, d) => s + (Number(d.emi) || 0), 0);
    if (emi > 0 && cur.income > 0) out.push('EMIs total ' + money(emi) + ' a month, ' + Math.round(emi / cur.income * 100) + '% of this month’s income' + (emi / cur.income > 0.4 ? ' — above the common 40% guideline, so avoid new EMIs.' : '.'));
    if (cur.net > 0) out.push('Allocate the ' + money(cur.net) + ' surplus on purpose: emergency reserve first, then the highest-rate loan or a named goal.');
  }
  return out.filter(Boolean).slice(0, 5);
}

/* ---------- model ---------- */
function buildReportModel_(period, snapshot, now) {
  const today = dateKey_(now);
  const ranges = getReportRanges_(period, today);
  const currency = currencySymbol_(snapshot.currency);
  const money = n => { const v = Math.round(Number(n) || 0); return (v < 0 ? '-' : '') + currency + ' ' + Math.abs(v).toLocaleString('en-IN'); };
  const bounds = ftHistoryBounds_(snapshot);
  const current = summarizePeriod_(snapshot, ranges.start, ranges.end, true);
  logHistoryWindowDiagnostics_(period + ' window', current, ranges.start, ranges.end);
  if (!current.historyDiagnostics.total) throw new Error(period + ' report not sent: the published snapshot has no transaction history, so totals would be misleading. Open FinTrack to publish a fresh snapshot.');
  const previous = summarizePeriod_(snapshot, ranges.prevStart, ranges.prevEnd, true);
  const previousValid = !!bounds.earliest && bounds.earliest <= ranges.prevStart;

  const generated = new Date(snapshot.generatedAt || 0);
  const genKey = generated.getTime() ? dateKey_(generated) : '';
  const trend = ranges.buckets.map(b => {
    const s = summarizePeriod_(snapshot, b.start, b.end, true);
    return { label: b.label, start: b.start, end: b.end, income: s.income, expense: s.expense, net: s.net, categories: s.categories, missing: !bounds.earliest || b.end < bounds.earliest || (!!genKey && b.start > genKey) };
  });

  const ageHours = generated.getTime() ? (Date.now() - generated.getTime()) / 3600000 : Infinity;
  const stale = ageHours > FT_STALE_HOURS[period];

  const monthStart = ranges.monthKey + '-01';
  const spendToDate = summarizePeriod_(snapshot, monthStart, ranges.end, true);
  const useSnapshotActuals = period === 'daily' && (!bounds.earliest || bounds.earliest > monthStart) && Array.isArray(snapshot.categories) && snapshot.month === ranges.monthKey;
  const mtd = spendToDate;
  const categoryRows = buildCategoryRows_(snapshot, spendToDate, ranges.monthKey, useSnapshotActuals);

  const accounts = (snapshot.accounts || []).map(a => ({ name: String(a.name || 'Account'), balance: Number(a.balance) || 0 })).sort((a, b) => b.balance - a.balance);

  const model = {
    ranges: ranges, today: today, mtd: mtd, generatedLabel: generated.getTime() ? Utilities.formatDate(generated, FT_TZ, 'd MMM, hh:mm a') : 'an unknown time', snapshot: snapshot, money: money, current: current, previous: previous, previousValid: previousValid,
    trend: trend, accounts: accounts, categoryRows: categoryRows, stale: stale, ageHours: ageHours, generated: generated, historyTruncated: !!snapshot.historyTruncated,
    repeatOverruns: [],
    catLabel: key => { const hit = categoryRows.find(r => r.category.toLowerCase() === key); if (hit) return hit.category; const e = Object.keys(current.categories).find(c => c.trim().toLowerCase() === key); return e || key; }
  };
  if (period === 'monthly') {
    const counts = {};
    for (let i = 0; i < 3; i++) {
      const ms = ftMonthStart_(ranges.monthKey, -i), key = ms.slice(0, 7);
      const entry = (snapshot.budgetHistory || []).find(x => x.month === key); if (!entry) continue;
      const act = summarizePeriod_(snapshot, ms, ftMonthEnd_(ms), true).categories;
      (entry.categories || []).forEach(b => {
        const nature = String(b.nature || 'essential').toLowerCase(); if (['positive', 'saving', 'savings', 'goal'].indexOf(nature) >= 0) return;
        const target = Number(b.planned) || Number(b.required) || 0; if (!(target > 0)) return;
        const lc = String(b.category || '').trim().toLowerCase();
        const actual = Object.keys(act).reduce((s, k) => s + (k.trim().toLowerCase() === lc ? act[k] : 0), 0);
        if (actual > target) counts[b.category] = (counts[b.category] || 0) + 1;
      });
    }
    model.repeatOverruns = Object.keys(counts).filter(k => counts[k] >= 2);
  }
  model.title = ranges.title; model.rangeLabel = ranges.rangeLabel; model.trendTitle = ranges.trendTitle;
  model.alert = buildAlert_(model);
  model.deepDive = buildDeepDive_(model);
  model.takeaways = buildTakeaways_(model);
  model.footer = 'Data as of ' + (generated.getTime() ? Utilities.formatDate(generated, FT_TZ, 'd MMM, hh:mm a') + ' IST' : 'unknown time') +
    ' · Transfers excluded · Category status = month-to-date vs ' + (categoryRows.carriedFrom ? 'plan carried from ' + categoryRows.carriedFrom : 'monthly plan') + ' · Not bank-reconciled' + (snapshot.historyTruncated ? ' · Older history truncated' : '');
  return model;
}

/* ---------- send ---------- */
function runFinTrackReport_(period, evt) {
  const props = PropertiesService.getScriptProperties();
  const cfg = period === 'daily'
    ? JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}')
    : ((JSON.parse(props.getProperty(FT_PROP_MULTI_CONFIG) || '{}').schedules || {})[period] || {});
  if (!cfg.enabled) { Logger.log(period + ' report paused; skipped.'); return; }
  const recipients = [...new Set((cfg.recipients || []).map(x => String(x).trim().toLowerCase()).filter(validEmail_))];
  if (!recipients.length) throw new Error('No valid recipients configured for the ' + period + ' report.');

  // A trigger firing twice must not mail twice. Manual runs (no trigger event) always send.
  const lastKey = FT_PROP_LASTSENT_PREFIX + period;
  if (evt && evt.triggerUid) {
    const last = Number(props.getProperty(lastKey)) || 0;
    if (Date.now() - last < FT_DUPLICATE_GUARD_MS) { Logger.log(period + ' report already sent ' + Math.round((Date.now() - last) / 60000) + ' min ago; duplicate trigger skipped.'); return; }
  }
  if (MailApp.getRemainingDailyQuota() < recipients.length) throw new Error('Gmail daily recipient quota is insufficient for ' + recipients.length + ' recipient(s).');

  const snapshot = period === 'daily' ? loadDailySnapshot_(props) : loadMultiSnapshot_().snapshot;
  assertFinTrackTimezone_(snapshot);
  const model = buildReportModel_(period, snapshot, new Date());
  const images = buildDashboardImages_(model);
  const s = model.current, money = model.money;
  const subject = 'FinTrack ' + model.title + ' — ' + ftFmtDate_(model.ranges.start, 'd MMM') + ' to ' + ftFmtDate_(model.ranges.end, 'd MMM yyyy');
  const plain = model.title + ' · ' + model.rangeLabel + '. Income ' + money(s.income) + ', expenses ' + money(s.expense) + ', net ' + money(s.net) + '. This email is a single dashboard image; enable images to view it.';

  const failed = []; let sent = 0;
  recipients.forEach(to => {
    try { MailApp.sendEmail({ to: to, subject: subject, htmlBody: dashboardImagesHtml_(images), inlineImages: images.inlineImages, body: plain }); sent++; }
    catch (err) { failed.push(to + ': ' + String(err && err.message || err)); Logger.log('Send failed for ' + to + ': ' + err); }
  });
  if (sent) props.setProperty(lastKey, String(Date.now()));
  Logger.log(period + ' report: sent ' + sent + '/' + recipients.length + '; range ' + model.ranges.start + '..' + model.ranges.end + '; snapshot age ' + (isFinite(model.ageHours) ? model.ageHours.toFixed(1) : 'unknown') + ' h.');
  if (failed.length) throw new Error(sent + ' of ' + recipients.length + ' sent. Failed: ' + failed.join(' | '));
}

/* ==========================================================================
 * Single-image KPI dashboard renderer (Google Slides -> PNG thumbnail).
 * drawDashboard_() only draws; buildDashboardImages_() handles the temp copy,
 * export and cleanup. The template's page size is used as-is: set it to
 * 720 x ~1150 pt (File > Page setup > Custom) for the most legible result —
 * the layout scales itself to whatever page height the template has.
 * ========================================================================== */

function dashboardImagesHtml_(images) {
  const key = images.keys && images.keys[0];
  const img = key ? '<img src="cid:' + key + '" alt="FinTrack financial dashboard" width="720" style="display:block;width:100%;max-width:720px;height:auto;border:0;margin:0 auto">' : '';
  return '<!doctype html><html><body style="margin:0;padding:8px;background:#f5f0e8;font-family:Arial,Helvetica,sans-serif"><div style="max-width:720px;margin:0 auto">' + img +
    '<div style="font-size:11px;color:#57534e;line-height:1.5;padding:8px 2px 0">' + html_(images.textSummary || '') + '</div></div></body></html>';
}

function buildDashboardImages_(model) {
  if (typeof SlidesApp === 'undefined' || typeof UrlFetchApp === 'undefined' || typeof DriveApp === 'undefined') {
    throw new Error('The dashboard image needs the Slides, Drive and UrlFetch services. Authorize the requested scopes and retry.');
  }
  const templateId = String(typeof FT_DASHBOARD_TEMPLATE_ID !== 'undefined' ? FT_DASHBOARD_TEMPLATE_ID : '').trim();
  if (!templateId || templateId === 'INSERT_SLIDES_TEMPLATE_ID_HERE') throw new Error('Set FT_DASHBOARD_TEMPLATE_ID to your Google Slides template presentation ID before sending.');

  let presId = '';
  try {
    // The copy is created INSIDE the try so a failure anywhere below still trashes it.
    presId = DriveApp.getFileById(templateId).makeCopy('FinTrack temporary email dashboard').getId();
    const pres = SlidesApp.openById(presId);
    const slide = pres.getSlides()[0];
    slide.getPageElements().forEach(e => e.remove());
    slide.getBackground().setSolidFill('#f4efe6');
    drawDashboard_(slide, pres.getPageWidth(), pres.getPageHeight(), model);
    pres.saveAndClose();

    const auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
    const metaUrl = 'https://slides.googleapis.com/v1/presentations/' + encodeURIComponent(presId) + '/pages/' + encodeURIComponent(slide.getObjectId()) + '/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE';
    const meta = UrlFetchApp.fetch(metaUrl, { headers: auth, muteHttpExceptions: true });
    if (meta.getResponseCode() < 200 || meta.getResponseCode() >= 300) throw new Error('Slides thumbnail API failed (' + meta.getResponseCode() + '): ' + meta.getContentText().slice(0, 300));
    const info = JSON.parse(meta.getContentText());
    if (!info.contentUrl) throw new Error('Slides thumbnail response did not include contentUrl.');
    // Only send the OAuth token to Google-owned hosts.
    const trusted = /^https:\/\/[a-z0-9.-]+\.(googleusercontent|googleapis|google)\.com\//i.test(info.contentUrl);
    const img = UrlFetchApp.fetch(info.contentUrl, { headers: trusted ? auth : {}, muteHttpExceptions: true });
    if (img.getResponseCode() < 200 || img.getResponseCode() >= 300) throw new Error('Dashboard PNG download failed (' + img.getResponseCode() + ').');
    const key = 'fintrackDashboard1', inlineImages = {};
    inlineImages[key] = img.getBlob().setName(key + '.png').setContentType('image/png');
    const s = model.current, m = model.money;
    return { inlineImages: inlineImages, keys: [key],
      textSummary: model.title + ' · ' + model.rangeLabel + '. Income ' + m(s.income) + ', expenses ' + m(s.expense) + ', net ' + m(s.net) + '.' };
  } finally {
    if (presId) { try { DriveApp.getFileById(presId).setTrashed(true); } catch (err) { Logger.log('Temporary dashboard cleanup warning: ' + err); } }
  }
}

function drawDashboard_(slide, pageW, pageH, m) {
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null;
  const A = SlidesApp.ParagraphAlignment;
  const trim = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const short = v => { const n = Math.abs(Number(v) || 0); return n >= 1e7 ? (n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? (n / 1e5).toFixed(1) + 'L' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(Math.round(n)); };

  function card(x, y, w, h, fill, border) {
    const sh = slide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, x, y, w, h);
    sh.getFill().setSolidFill(fill || '#fffdf9');
    if (border) { sh.getBorder().getLineFill().setSolidFill(border); sh.getBorder().setWeight(1); } else sh.getBorder().setTransparent();
    return sh;
  }
  function bar(x, y, w, h, fill) { const sh = slide.insertShape(SlidesApp.ShapeType.RECTANGLE, x, y, w, Math.max(0.5, h)); sh.getFill().setSolidFill(fill); sh.getBorder().setTransparent(); return sh; }
  function dot(cx, cy, r, fill) { const sh = slide.insertShape(SlidesApp.ShapeType.ELLIPSE, cx - r, cy - r, r * 2, r * 2); sh.getFill().setSolidFill(fill); sh.getBorder().getLineFill().setSolidFill('#ffffff'); sh.getBorder().setWeight(0.75); return sh; }
  function line(x1, y1, x2, y2, color, w) { const l = slide.insertLine(SlidesApp.LineCategory.STRAIGHT, x1, y1, x2, y2); l.getLineFill().setSolidFill(color); l.setWeight(w || 1.5); return l; }
  function txt(x, y, w, h, text, size, color, bold, align, top) {
    const sh = slide.insertTextBox(String(text == null ? '' : text), x, y, w, h);
    sh.setContentAlignment(top ? SlidesApp.ContentAlignment.TOP : SlidesApp.ContentAlignment.MIDDLE);
    const t = sh.getText(), st = t.getTextStyle();
    st.setFontFamily('Arial'); st.setFontSize(size || 10); st.setForegroundColor(color || '#1c1917'); st.setBold(!!bold);
    if (align) t.getParagraphStyle().setParagraphAlignment(align);
    return sh;
  }

  /* ----- content caps keep the page legible however much data exists ----- */
  const MAX_ACC = 18, MAX_CAT = 16;
  const accounts = m.accounts, accShown = accounts.slice(0, MAX_ACC), accHidden = accounts.length - accShown.length;
  const cats = m.categoryRows.slice(0, MAX_CAT), catHidden = m.categoryRows.length - cats.length;
  const dd = m.deepDive, take = m.takeaways;
  const alert = m.alert, nLines = alert.lines.length;
  const maxSubRows = dd.length ? Math.max(1, ...dd.map(c => c.subs.length + (c.otherCount ? 1 : 0))) : 1;

  /* ----- natural (unscaled) geometry ----- */
  const margin = 14, gap = 8, usableW = pageW - margin * 2, hdrH = 44, panelHdr = 26, footH = 20;
  const accCols = 3, catCols = 2;
  const accRows = Math.max(1, Math.ceil(accShown.length / accCols)), catRows = Math.max(1, Math.ceil(cats.length / catCols));
  const nat = { banner: 16 + nLines * 16, hero: 156, accRow: 30, catRow: 32, ddHead: 70, subRow: 30, tkRow: 27 };
  const fixed = margin * 2 + hdrH + gap * 6 + footH;
  const flexNat = (nat.hero) + (panelHdr + accRows * nat.accRow + 10) + (panelHdr + catRows * nat.catRow + 10) + (panelHdr + nat.ddHead + maxSubRows * nat.subRow + 10) + (panelHdr + Math.max(1, take.length) * nat.tkRow + 10) + nat.banner;
  const naturalPageH = Math.round(fixed + flexNat);
  let scale = (pageH - fixed) / flexNat;
  scale = Math.max(0.6, Math.min(1.3, scale));
  const fs = pt => Math.round(pt * Math.max(0.78, Math.min(1.15, 1 + (scale - 1) * 0.5)) * 10) / 10;
  const H = { banner: Math.round(nat.banner * scale), hero: Math.round(nat.hero * scale), accRow: Math.round(nat.accRow * scale), catRow: Math.round(nat.catRow * scale), ddHead: Math.round(nat.ddHead * scale), subRow: Math.round(nat.subRow * scale), tkRow: Math.round(nat.tkRow * scale) };
  Logger.log('Dashboard layout: template ' + Math.round(pageW) + 'x' + Math.round(pageH) + ' pt; natural height ' + naturalPageH + ' pt; scale ' + scale.toFixed(2) + (scale < 0.8 ? ' WARNING: content is being squeezed — enlarge the template page height to about ' + naturalPageH + ' pt' : ''));

  let y = margin;

  /* ----- header ----- */
  card(margin, y, usableW, hdrH, '#292524', '#b45309');
  bar(margin + 1, y + 6, 4, hdrH - 12, '#f59e0b');
  txt(margin + 14, y + 4, usableW * 0.58, hdrH - 8, '📊 FinTrack  ·  ' + m.title, 15.5, '#faf7f2', true, A.START);
  txt(margin + usableW * 0.58, y + 4, usableW * 0.40, hdrH - 8, '🗓️ ' + m.rangeLabel, 9.5, '#fde68a', true, A.END);
  y += hdrH + gap;

  /* ----- 1. alert ----- */
  card(margin, y, usableW, H.banner, alert.bg, alert.border);
  bar(margin + 1, y + 5, 5, H.banner - 10, alert.accent);
  txt(margin + 14, y + 3, usableW - 24, 15, alert.badge, fs(9.5), alert.fg, true, A.START);
  alert.lines.forEach((ln, i) => {
    const ly = y + 18 + i * 16 * scale;
    txt(margin + 14, ly, 92, 15, ln.tag, fs(7.6), alert.accent, true, A.START);
    txt(margin + 104, ly, usableW - 116, 15 * Math.max(1, scale), trim(ln.text, 135), fs(8.8), alert.body, false, A.START);
  });
  y += H.banner + gap;

  /* ----- 2. KPIs + trend graph ----- */
  const leftW = Math.round(usableW * 0.46), rightW = usableW - leftW - gap, kpiW = Math.floor((leftW - gap) / 2), kpiH = Math.floor((H.hero - gap) / 2);
  const dInc = prev ? ftPct_(cur.income, prev.income) : null, dExp = prev ? ftPct_(cur.expense, prev.expense) : null;
  const rate = cur.income > 0 ? cur.net / cur.income * 100 : null;
  const hasData = cur.count > 0;
  const kpis = [
    { label: '↗ INCOME', val: hasData ? money(cur.income) : '—', accent: '#047857', bg: '#f0fdf4', border: '#bbf7d0', sub: dInc !== null ? ftArrow_(dInc) + ' vs ' + m.ranges.comparisonLabel : 'Recorded inflows' },
    { label: '↘ EXPENSES', val: hasData ? money(cur.expense) : '—', accent: '#b91c1c', bg: '#fef2f2', border: '#fecaca', sub: dExp !== null ? ftArrow_(dExp) + ' vs ' + m.ranges.comparisonLabel : 'Recorded outflows' },
    { label: '◈ NET CASH FLOW', val: hasData ? money(cur.net) : '—', accent: cur.net >= 0 ? '#047857' : '#b91c1c', bg: '#fffdf9', border: '#d6cfc2', sub: cur.net >= 0 ? 'Surplus' : 'Deficit' },
    { label: '% SAVINGS RATE', val: rate === null ? '—' : Math.round(rate) + '%', accent: rate !== null && rate < 0 ? '#b91c1c' : '#b45309', bg: '#fffbeb', border: '#fde68a', sub: cur.count + ' transactions' }
  ];
  kpis.forEach((k, i) => {
    const kx = margin + (i % 2) * (kpiW + gap), ky = y + Math.floor(i / 2) * (kpiH + gap);
    card(kx, ky, kpiW, kpiH, k.bg, k.border); bar(kx + 1, ky + 7, 3.5, kpiH - 14, k.accent);
    txt(kx + 9, ky + 3, kpiW - 14, 14, k.label, fs(8), '#57534e', true, A.START);
    txt(kx + 9, ky + 17, kpiW - 14, Math.max(18, kpiH - 34), k.val, fs(14), k.accent, true, A.START);
    txt(kx + 9, ky + kpiH - 16, kpiW - 14, 13, trim(k.sub, 30), fs(7.4), '#57534e', false, A.START);
  });

  const cx = margin + leftW + gap;
  card(cx, y, rightW, H.hero, '#fffdf9', '#d6cfc2'); bar(cx + 1, y + 1, rightW - 2, panelHdr, '#f5efe6');
  txt(cx + 9, y + 2, rightW - 110, panelHdr - 4, '📈 ' + m.trendTitle, fs(7.8), '#292524', true, A.START);
  bar(cx + rightW - 112, y + 10, 7, 7, '#059669'); txt(cx + rightW - 103, y + 3, 40, panelHdr - 6, 'Inc', fs(7.6), '#047857', true, A.START);
  bar(cx + rightW - 60, y + 10, 7, 7, '#dc2626'); txt(cx + rightW - 51, y + 3, 40, panelHdr - 6, 'Exp', fs(7.6), '#b91c1c', true, A.START);
  const tr = m.trend, plotX = cx + 12, plotW = rightW - 24, baseY = y + H.hero - 22, maxBarH = Math.max(24, H.hero - panelHdr - 44);
  const maxVal = Math.max(1, ...tr.map(r => Math.max(r.income, r.expense)));
  bar(plotX, baseY - maxBarH, plotW, 0.5, '#e7e0d5'); bar(plotX, baseY - Math.round(maxBarH / 2), plotW, 0.5, '#e7e0d5'); bar(plotX, baseY, plotW, 1, '#a8a29e');
  const slotW = plotW / tr.length, barW = Math.min(18, Math.max(6, Math.floor((slotW - 8) / 2)));
  const pts = [];
  tr.forEach((r, i) => {
    const mid = plotX + i * slotW + slotW / 2;
    if (r.missing) { txt(plotX + i * slotW, baseY - 16, slotW, 12, 'n/a', fs(7), '#a8a29e', false, A.CENTER); }
    else {
      const ih = r.income > 0 ? Math.max(3, Math.round(r.income / maxVal * maxBarH)) : 1, eh = r.expense > 0 ? Math.max(3, Math.round(r.expense / maxVal * maxBarH)) : 1;
      bar(mid - barW - 1, baseY - ih, barW, ih, r.income > 0 ? '#059669' : '#e7e0d5');
      bar(mid + 1, baseY - eh, barW, eh, r.expense > 0 ? '#dc2626' : '#e7e0d5');
      if (r.expense > 0) txt(mid - 6, Math.max(y + panelHdr + 1, baseY - eh - 17), barW + 14, 12, short(r.expense), fs(6.8), '#b91c1c', true, A.CENTER);
      if (r.income > 0 && tr.length <= 6) txt(mid - barW - 10, Math.max(y + panelHdr + 1, baseY - ih - 15), barW + 12, 12, short(r.income), fs(6.8), '#047857', true, A.CENTER);
      pts.push({ x: mid + 1 + barW / 2, y: baseY - eh });
    }
    txt(plotX + i * slotW - 2, baseY + 2, slotW + 4, 16, trim(r.label, 10), fs(6.8), '#44403c', true, A.CENTER);
  });
  // Spend trendline across the expense bars
  for (let i = 1; i < pts.length; i++) line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, '#292524', 1.4);
  pts.forEach(p => dot(p.x, p.y, 2.4, '#292524'));
  y += H.hero + gap;

  /* ----- 3. accounts ----- */
  const total = accounts.reduce((s, a) => s + a.balance, 0), accH = panelHdr + accRows * H.accRow + 10;
  card(margin, y, usableW, accH, '#fffdf9', '#cbdfd9'); bar(margin + 1, y + 1, usableW - 2, panelHdr, '#eef6f4');
  txt(margin + 10, y + 2, 300, panelHdr - 4, '🏦 ACCOUNT BALANCES (' + accounts.length + ')', fs(9.6), '#0f766e', true, A.START);
  txt(margin + usableW - 250, y + 2, 240, panelHdr - 4, '💰 Consolidated: ' + money(total), fs(10.2), total < 0 ? '#b91c1c' : '#0f766e', true, A.END);
  if (!accShown.length) txt(margin + 10, y + panelHdr + 6, usableW - 20, 22, 'No account balances in the snapshot.', fs(9), '#78716c', false, A.START);
  const colW = (usableW - 24) / accCols;
  accShown.forEach((a, i) => {
    const ax = margin + 8 + (i % accCols) * (colW + 4), ay = y + panelHdr + 5 + Math.floor(i / accCols) * H.accRow, ic = accountIcon_(a.name);
    card(ax, ay, colW, H.accRow - 3, '#faf7f2', '#e5dfd3');
    txt(ax + 4, ay + 1, colW * 0.56, H.accRow - 5, ic[0] + ' ' + trim(a.name, 16), fs(8.8), '#292524', true, A.START);
    txt(ax + 4 + colW * 0.56, ay + 1, colW * 0.44 - 8, H.accRow - 5, money(a.balance), fs(8.8), a.balance < 0 ? '#b91c1c' : '#1c1917', true, A.END);
  });
  if (accHidden > 0) txt(margin + 10, y + accH - 11, usableW - 20, 10, '+ ' + accHidden + ' more accounts included in the consolidated balance', fs(6.8), '#78716c', false, A.END);
  y += accH + gap;

  /* ----- 4. category status ----- */
  const catH = panelHdr + catRows * H.catRow + 10;
  card(margin, y, usableW, catH, '#fffdf9', '#e6d8b5'); bar(margin + 1, y + 1, usableW - 2, panelHdr, '#fbf5e6');
  txt(margin + 10, y + 2, 360, panelHdr - 4, '🎯 CATEGORY SPEND STATUS · ' + ftFmtDate_(m.ranges.monthKey + '-01', 'MMM yyyy') + ' vs PLAN' + (catHidden > 0 ? ' (top ' + MAX_CAT + ' of ' + m.categoryRows.length + ')' : ''), fs(8.8), '#92400e', true, A.START);
  txt(margin + usableW - 210, y + 2, 200, panelHdr - 4, '🟢 On track  🟠 ≥80%  🔴 Over', fs(7.8), '#57534e', false, A.END);
  if (!cats.length) txt(margin + 10, y + panelHdr + 6, usableW - 20, 22, 'No category spending or budget data for this month.', fs(9), '#78716c', false, A.START);
  const catW = (usableW - 24) / catCols;
  cats.forEach((c, i) => {
    const bx = margin + 8 + (i % catCols) * (catW + 8), by = y + panelHdr + 5 + Math.floor(i / catCols) * H.catRow, ic = categoryIcon_(c.category);
    const pct = c.pct, color = pct === null ? '#57534e' : (c.positive ? (pct >= 100 ? '#059669' : '#d97706') : (pct > 100 ? '#dc2626' : pct >= 80 ? '#d97706' : '#059669'));
    const lw = Math.round(catW * 0.46), rw = catW - lw - 4, lh = Math.max(13, H.catRow - 11);
    txt(bx + 2, by, lw, lh, ic[0] + ' ' + trim(c.category, 17), fs(8.8), '#1c1917', true, A.START);
    txt(bx + 2 + lw, by, rw, lh, pct === null ? money(c.actual) + ' · no plan' : Math.round(pct) + '%  ' + short(c.actual) + ' / ' + short(c.target), fs(8.2), color, true, A.END);
    bar(bx + 2, by + lh + 1, catW - 4, 5, '#e7e0d5');
    if (pct !== null && pct > 0) bar(bx + 2, by + lh + 1, Math.max(5, (catW - 4) * Math.min(1, pct / 100)), 5, color);
  });
  y += catH + gap;

  /* ----- 5. deep dive ----- */
  const ddH = panelHdr + H.ddHead + maxSubRows * H.subRow + 10, top3 = dd.reduce((s, c) => s + c.amount, 0);
  card(margin, y, usableW, ddH, '#fffdf9', '#d8d0e8'); bar(margin + 1, y + 1, usableW - 2, panelHdr, '#f3effa');
  txt(margin + 10, y + 2, 340, panelHdr - 4, '🔎 DEEP DIVE · TOP 3 CATEGORIES & THEIR SUBCATEGORIES', fs(8.8), '#5b21b6', true, A.START);
  txt(margin + usableW - 240, y + 2, 230, panelHdr - 4, dd.length && cur.expense > 0 ? 'Top 3 = ' + Math.round(top3 / cur.expense * 100) + '% of period spend' : '', fs(8.2), '#6d28d9', true, A.END);
  if (!dd.length) txt(margin + 12, y + panelHdr + 10, usableW - 24, 24, 'No expense transactions in this period.', fs(9), '#78716c', false, A.START);
  const pal = [['#0284c7', '#f8fbfd', '#bae6fd'], ['#ea580c', '#fffaf5', '#fed7aa'], ['#7c3aed', '#faf8ff', '#ddd6fe']], ddW = (usableW - 24) / 3;
  dd.forEach((c, i) => {
    const bx = margin + 8 + i * (ddW + 4), by = y + panelHdr + 5, bh = ddH - panelHdr - 10, ic = categoryIcon_(c.name);
    card(bx, by, ddW, bh, pal[i][1], pal[i][2]); bar(bx + 1, by + 4, ddW - 2, 2.5, pal[i][0]);
    txt(bx + 6, by + 8, ddW - 12, 15, ic[0] + ' ' + trim((i + 1) + '. ' + c.name, 19), fs(9.4), pal[i][0], true, A.START);
    txt(bx + 6, by + 24, ddW * 0.5, 16, money(c.amount), fs(10.5), '#1c1917', true, A.START);
    const trendTxt = c.isNew ? 'New driver' : c.deltaPct === null ? Math.round(c.share) + '% of spend' : ftArrow_(c.deltaPct) + ' vs prior';
    const trendCol = c.deltaPct !== null && c.deltaPct > 5 ? '#dc2626' : c.deltaPct !== null && c.deltaPct < -5 ? '#059669' : '#57534e';
    txt(bx + 6 + ddW * 0.5, by + 24, ddW * 0.5 - 12, 16, trendTxt, fs(8), trendCol, true, A.END);
    bar(bx + 6, by + 43, ddW - 12, 4, '#e7e0d5'); bar(bx + 6, by + 43, Math.max(4, (ddW - 12) * Math.min(1, c.share / 100)), 4, pal[i][0]);
    txt(bx + 6, by + 48, ddW - 12, 13, Math.round(c.share) + '% of period spend · top subcategories:', fs(7.2), '#57534e', false, A.START);
    if (!c.subs.length) txt(bx + 6, by + H.ddHead - 4, ddW - 12, 22, 'No subcategory recorded.', fs(8), '#78716c', false, A.START);
    c.subs.forEach((s, si) => {
      const sy = by + H.ddHead - 4 + si * H.subRow;
      bar(bx + 4, sy, ddW - 8, H.subRow - 2, '#f3eee6');
      txt(bx + 6, sy + 1, ddW * 0.5, 13, (si + 1) + '. ' + trim(s.name, 16), fs(8), '#292524', true, A.START);
      txt(bx + ddW * 0.45, sy + 1, ddW * 0.55 - 8, 13, money(s.amount) + ' (' + Math.round(s.share) + '%)', fs(8), '#1c1917', true, A.END);
      const sub2 = (s.isNew ? 'new this period' : s.deltaPct !== null ? ftArrow_(s.deltaPct) + ' vs prior' : '') + (s.note ? (s.isNew || s.deltaPct !== null ? ' · ' : '') + '“' + s.note + '”' : '');
      txt(bx + 8, sy + 14, ddW - 16, Math.max(9, H.subRow - 16), sub2 ? '↳ ' + trim(sub2, 50) : '', fs(6.8), s.deltaPct !== null && s.deltaPct > 30 ? '#b91c1c' : '#78716c', false, A.START);
    });
    if (c.otherCount) {
      const sy = by + H.ddHead - 4 + c.subs.length * H.subRow;
      bar(bx + 4, sy, ddW - 8, H.subRow - 2, '#f3eee6');
      txt(bx + 6, sy + 1, ddW * 0.5, 13, '+ ' + c.otherCount + ' more', fs(8), '#57534e', true, A.START);
      txt(bx + ddW * 0.45, sy + 1, ddW * 0.55 - 8, 13, money(c.otherAmount) + ' (' + Math.round(c.otherAmount / c.amount * 100) + '%)', fs(8), '#57534e', true, A.END);
    }
  });
  y += ddH + gap;

  /* ----- 6. takeaways ----- */
  const label = { daily: 'FOR TODAY & THE NEXT FEW DAYS', weekly: 'FOR NEXT WEEK', biweekly: 'FOR THE SECOND HALF OF THE MONTH', monthly: 'FOR NEXT MONTH' }[m.ranges.period];
  const tkH = panelHdr + Math.max(1, take.length) * H.tkRow + 10;
  card(margin, y, usableW, tkH, '#fffdf9', '#c6dfd5'); bar(margin + 1, y + 1, usableW - 2, panelHdr, '#edf7f2');
  txt(margin + 10, y + 2, usableW - 20, panelHdr - 4, '💡 KEY TAKEAWAYS · ' + label, fs(9.2), '#065f46', true, A.START);
  if (!take.length) txt(margin + 12, y + panelHdr + 6, usableW - 24, 22, 'Not enough recorded data to give advice for this period.', fs(9), '#78716c', false, A.START);
  take.forEach((t, i) => {
    const ty = y + panelHdr + 5 + i * H.tkRow;
    if (i % 2 === 1) bar(margin + 6, ty, usableW - 12, H.tkRow - 2, '#f7f3eb');
    txt(margin + 10, ty + 1, usableW - 20, H.tkRow - 3, '▸ ' + trim(t, 175), fs(8.6), '#292524', false, A.START);
  });
  y += tkH + 6;

  txt(margin, Math.min(pageH - footH - 2, y), usableW, footH, m.footer, fs(6.8), m.stale ? '#b45309' : '#57534e', false, A.CENTER);
}

function finiteAmount_(value) {
  if (typeof value === 'number') return isFinite(value) ? value : 0;
  const cleaned=String(value==null?'':value).replace(/[₹,$£€\s]/g,'').replace(/,/g,'');
  const n=Number(cleaned);
  return isFinite(n) ? n : 0;
}

function recordDateKey_(record) {
  if (!record) return '';
  const raw = record.date != null ? record.date :
    record.transactionDate != null ? record.transactionDate :
    record.dateTime != null ? record.dateTime :
    record.timestamp != null ? record.timestamp :
    record.createdAt != null ? record.createdAt : '';
  if (raw instanceof Date && !isNaN(raw.getTime())) return dateKey_(raw);
  if (typeof raw === 'number' && isFinite(raw)) {
    const ms = Math.abs(raw) < 100000000000 ? raw * 1000 : raw;
    const d = new Date(ms); return isNaN(d.getTime()) ? '' : dateKey_(d);
  }
  const value = String(raw || '').trim();
  if (!value) return '';
  // Preserve calendar date in ISO strings; do not let UTC conversion shift the local day.
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1]+'-'+iso[2]+'-'+iso[3];
  // FinTrack exports commonly use local day-first date strings.
  const dmy = value.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (dmy) {
    const day=Number(dmy[1]), month=Number(dmy[2]), year=Number(dmy[3]);
    if (day>=1 && day<=31 && month>=1 && month<=12) {
      const d=new Date(year,month-1,day); if(d.getFullYear()===year && d.getMonth()===month-1 && d.getDate()===day) return dateKey_(d);
    }
  }
  // Handle epoch timestamps passed as strings.
  if (/^\d{10,13}$/.test(value)) {
    const n=Number(value), d=new Date(n<100000000000?n*1000:n); return isNaN(d.getTime())?'':dateKey_(d);
  }
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? '' : dateKey_(parsed);
}

function logHistoryWindowDiagnostics_(label, summary, start, end) {
  const d=summary && summary.historyDiagnostics ? summary.historyDiagnostics : {total:0,dated:0,matched:0,latest:''};
  Logger.log(label+' history diagnostics: window='+start+'..'+end+'; records='+d.total+'; dateParsed='+d.dated+'; matched='+d.matched+'; latest='+d.latest);
  if (d.total>0 && d.dated===0) throw new Error('Transaction history contains records, but no supported transaction date could be read. Email not sent to prevent misleading zero totals.');
}

function summarizePeriod_(snapshot, start, end, quiet) {
  const historyRows = Array.isArray(snapshot.historyRecords) ? snapshot.historyRecords : [];
  const detailRows = Array.isArray(snapshot.transactionDetails) ? snapshot.transactionDetails : [];
  const firstNonEmpty_ = (...values) => {
    for (const value of values) {
      if (value == null) continue;
      const text = String(value).trim();
      if (text) return text;
    }
    return '';
  };
  const subcategoryOf_ = r => firstNonEmpty_(
    r && r.subcategory, r && r.subCategory, r && r.sub_category,
    r && r.expenseSubcategory, r && r.expense_subcategory,
    r && r.subcategoryName, r && r.subCategoryName,
    r && r.sub_category_name, r && r.subCategoryLabel
  );
  const commentOf_ = r => firstNonEmpty_(r && r.comment, r && r.comments, r && r.notes, r && r.note, r && r.description, r && r.memo);
  const matchKey_ = r => [
    recordDateKey_(r),
    String(r && (r.kind || r.type || r.transactionType) || '').trim().toLowerCase(),
    finiteAmount_(r && r.amount),
    String(r && r.category || '').trim().toLowerCase(),
    String(r && (r.note || r.comment || r.comments || r.notes || r.description || '')).trim().toLowerCase()
  ].join('|');
  const detailQueues_ = new Map();
  detailRows.forEach(detail => {
    if (!detail || typeof detail !== 'object') return;
    const key = matchKey_(detail);
    if (!detailQueues_.has(key)) detailQueues_.set(key, []);
    detailQueues_.get(key).push(detail);
  });
  const baseRows = historyRows.length ? historyRows : detailRows;
  const allRows = baseRows.map(row => {
    if (!row || typeof row !== 'object') return row;
    const queue = detailQueues_.get(matchKey_(row));
    const detail = queue && queue.length ? queue.shift() : null;
    if (!detail) return row;
    const subcategory = subcategoryOf_(row) || subcategoryOf_(detail);
    const comment = commentOf_(row) || commentOf_(detail);
    if (!subcategory && !comment) return row;
    return Object.assign({}, row, {
      subcategory: subcategory,
      comment: comment,
      note: firstNonEmpty_(row.note, row.notes, row.comment, row.comments, row.description, detail.note, detail.notes, detail.comment, detail.comments, detail.description)
    });
  });
  const normalizedRows = allRows.map(r => ({ record:r, dateKey:recordDateKey_(r) })).filter(x => x.dateKey);
  const rows = normalizedRows.filter(x => x.dateKey >= start && x.dateKey <= end).map(x => x.record);
  const out = {
    income:0, expense:0, net:0, count:rows.length, categories:{}, categoryIncome:{},
    subcategories:{}, subcategoryComments:{}, subcategoryCommentDetails:{},
    historyDiagnostics:{
      total:allRows.length, dated:normalizedRows.length, matched:rows.length,
      latest:normalizedRows.reduce((m,x)=>x.dateKey>m?x.dateKey:m,'')
    }
  };
  rows.forEach(r => {
    const amount = Math.max(0, finiteAmount_(r.amount));
    const cat = String(r.category || 'Uncategorised').trim() || 'Uncategorised';
    const kind = String(r.kind || r.type || r.transactionType || '').trim().toLowerCase();
    if (kind === 'income') {
      out.income += amount;
      out.categoryIncome[cat] = (out.categoryIncome[cat] || 0) + amount;
    } else if (kind === 'expense') {
      out.expense += amount;
      out.categories[cat] = (out.categories[cat] || 0) + amount;
      const sub = subcategoryOf_(r) || '(No subcategory recorded)';
      const key = cat.toLowerCase();
      if (!out.subcategories[key]) out.subcategories[key] = {};
      out.subcategories[key][sub] = (out.subcategories[key][sub] || 0) + amount;
      const comment = commentOf_(r);
      if (comment) {
        if (!out.subcategoryComments[key]) out.subcategoryComments[key] = {};
        if (!out.subcategoryComments[key][sub]) out.subcategoryComments[key][sub] = {};
        out.subcategoryComments[key][sub][comment] = (out.subcategoryComments[key][sub][comment] || 0) + amount;
        if (!out.subcategoryCommentDetails[key]) out.subcategoryCommentDetails[key] = {};
        if (!out.subcategoryCommentDetails[key][sub]) out.subcategoryCommentDetails[key][sub] = {};
        if (!out.subcategoryCommentDetails[key][sub][comment]) out.subcategoryCommentDetails[key][sub][comment] = {amount:0,count:0};
        out.subcategoryCommentDetails[key][sub][comment].amount += amount;
        out.subcategoryCommentDetails[key][sub][comment].count += 1;
      }
    }
  });
  out.net = out.income - out.expense;
  if (!quiet) Logger.log('FinTrack report aggregation: history=' + out.historyDiagnostics.total +
    '; dated=' + out.historyDiagnostics.dated + '; matched=' + out.historyDiagnostics.matched +
    '; latest=' + out.historyDiagnostics.latest + '; categories=' + Object.keys(out.categories).length +
    '; subcategoryGroups=' + Object.values(out.subcategories).reduce((n,x)=>n+Object.keys(x).length,0));
  return out;
}

function dateKey_(d) {
  return Utilities.formatDate(d, 'Asia/Kolkata', 'yyyy-MM-dd');
}
function parseDateKey_(key) {
  const p = String(key).split('-').map(Number);
  return new Date(p[0], p[1]-1, p[2]);
}

/**
 * Run once after replacing the project with this single canonical file.
 * Removes legacy report triggers in this project and recreates the saved schedules.
 * It does not change recipients, times, snapshots, secrets or schedule enablement.
 */
function installFinTrackV125Triggers() {
  const handlers = ['sendDailyFinTrackEmail','sendWeeklyFinTrackEmail','sendBiweeklyFinTrackEmail','sendMonthlyFinTrackEmail'];
  ScriptApp.getProjectTriggers().forEach(t => {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  const props = PropertiesService.getScriptProperties();
  const daily = JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}');
  const multi = JSON.parse(props.getProperty(FT_PROP_MULTI_CONFIG) || '{}');
  if (daily.enabled && Array.isArray(daily.recipients) && daily.recipients.length) recreateDailyTrigger_(daily.time || '08:00');
  if (multi.schedules) recreateMultiTriggers_(multi.schedules);
  Logger.log('FINTRACK_IMAGE_DASHBOARD_V127_0 installed. Daily=' + !!daily.enabled + '; weekly=' + !!(multi.schedules && multi.schedules.weekly && multi.schedules.weekly.enabled) + '; biweekly=' + !!(multi.schedules && multi.schedules.biweekly && multi.schedules.biweekly.enabled) + '; monthly=' + !!(multi.schedules && multi.schedules.monthly && multi.schedules.monthly.enabled));
  return 'FinTrack v127 report triggers rebuilt from existing saved settings.';
}

function recreateDailyTrigger_(time) {
  deleteDailyTriggers_();
  const parts = time.split(':').map(Number);
  const hour = Math.max(0, Math.min(23, parts[0]));
  const minute = Math.max(0, Math.min(59, parts[1]));
  ScriptApp.newTrigger(FT_TRIGGER_HANDLER)
    .timeBased()
    .inTimezone('Asia/Kolkata')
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

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
