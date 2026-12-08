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
      ensureDailyTrigger_(time);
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

function recreateMultiTriggers_(schedules, force) {
  const handlers = {
    weekly: 'sendWeeklyFinTrackEmail',
    biweekly: 'sendBiweeklyFinTrackEmail',
    monthly: 'sendMonthlyFinTrackEmail'
  };
  const props = PropertiesService.getScriptProperties();
  const want = Object.keys(handlers).filter(k => schedules[k] && schedules[k].enabled);
  const sig = want.map(k => k + '|' + String(schedules[k].time || '08:00')).join(',');
  const existing = ScriptApp.getProjectTriggers();
  const have = existing.filter(t => Object.values(handlers).indexOf(t.getHandlerFunction()) >= 0);
  if (!force && have.length === want.length && props.getProperty(FT_PROP_TRIGGER_SIG + 'multi') === sig) return false;
  have.forEach(t => ScriptApp.deleteTrigger(t));
  props.setProperty(FT_PROP_TRIGGER_SIG + 'multi', sig);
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
const FT_PROP_LASTRUN_PREFIX = 'FT_REPORT_LASTRUN_';   // last run of any kind + what happened (sent / skipped / error)
// Only blocks a trigger that fires twice within minutes. It is stamped by TRIGGER sends only (never by manual runs),
// otherwise a manual test in the afternoon would silently swallow the next morning's scheduled email.
const FT_DUPLICATE_GUARD_MS = 3 * 3600 * 1000;
const FT_PROP_TRIGGER_SIG = 'FT_TRIGGER_SIG_';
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

function getReportRanges_(period, today, hour) {
  const r = { period: period, buckets: [] };
  const dow = ftDow_(today);
  if (period === 'daily') {
    // Completed days only: a partial day would be compared with full days. A late-evening send (21:00+) counts today.
    r.end = (Number(hour) >= 21) ? today : ftAddDays_(today, -1); r.start = ftAddDays_(r.end, -4);
    r.prevEnd = ftAddDays_(r.start, -1); r.prevStart = ftAddDays_(r.prevEnd, -4);
    for (let i = 6; i >= 0; i--) { const k = ftAddDays_(r.end, -i); r.buckets.push({ label: ftFmtDate_(k, 'd MMM'), start: k, end: k }); }
    r.title = 'Daily Financial Brief'; r.rangeLabel = 'Last 5 full days · ' + ftFmtDate_(r.start, 'd MMM') + ' – ' + ftFmtDate_(r.end);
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
  const spendRows = m.categoryRows.filter(c => !c.positive && c.target > 0 && !ftIsRequired_(m.categoryRows, c.category));   // required commitments (rent, EMI…) are not something to cut

  // Category line
  const over = spendRows.filter(c => c.actual > c.target).sort((a, b) => (b.actual - b.target) - (a.actual - a.target));
  const near = spendRows.filter(c => c.pct >= 85 && c.actual <= c.target).sort((a, b) => b.pct - a.pct);
  const topCat = Object.entries(cur.categories).filter(e => !ftIsRequired_(m.categoryRows, e[0])).sort((a, b) => b[1] - a[1])[0];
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
    lines.unshift({ tag: 'DATA', text: 'Snapshot is from ' + m.generatedLabel + ' (' + Math.round(m.ageHours) + ' h old)' + (m.ranges.end > (m.generated.getTime() ? dateKey_(m.generated) : '') ? ' and does not cover the whole period' : '') + '. Entries made after that are NOT in this report — open FinTrack to refresh.' });
  }

  const tones = [
    { badge: '✅ ON TRACK', bg: '#0e2a23', border: '#1f6f58', accent: '#2dd4a0', fg: '#7ff0cb', body: '#d1fae5' },
    { badge: '⚠️ WATCH CLOSELY', bg: '#2c2410', border: '#8a6d1a', accent: '#fbbf24', fg: '#fcd34d', body: '#fef3c7' },
    { badge: '⛔ ACTION REQUIRED', bg: '#321520', border: '#9f2f4a', accent: '#ff6b86', fg: '#ff93a8', body: '#ffe4ea' }
  ];
  if (!lines.length) lines.push({ tag: 'SUMMARY', text: 'No expenses recorded in this period.' });
  return Object.assign({ lines: lines.slice(0, 4) }, tones[level]);
}

/* ---------- where money is leaking ---------- */
const FT_PENALTY_RE = /late (?:payment )?(?:fee|charge)|penalt(?:y|ies)|overdraft|bounce|\bfine\b(?! dining)|surcharge|convenience (?:fee|charge)|processing fee|bank charge|service charge|annual fee|maintenance fee|atm (?:fee|charge)|forex|mark-?up|reversal fee|finance charge|interest charge/i;
const FT_EATOUT_RE = /eating out|dining|restaurant|takeaway|take-away|food delivery|swiggy|zomato|caf[eé]|coffee|snack|fast food|pizza|burger/i;
const FT_SUBS_RE = /subscription|membership|netflix|prime video|amazon prime|hotstar|spotify|youtube (?:premium|music)|zee5|sony ?liv|gym/i;
const FT_PROTECTED_RE = /\b(emi|loan|rent|insurance|tax|tuition|school|mortgage)\b/i;

function buildLeaks_(m) {
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null, rows = cur.expenseRows || [], mrows = (m.mtd && m.mtd.expenseRows) || [];
  const natureOf = name => { const r = m.categoryRows.find(x => x.category.toLowerCase() === String(name).toLowerCase()); return r ? r.nature : 'flexible'; };
  const isProtected = name => ['positive', 'saving', 'savings', 'goal'].indexOf(natureOf(name)) >= 0 || FT_PROTECTED_RE.test(String(name));
  const text = r => [r.category, r.subcategory, r.note].join(' ');
  const shortM = v => { const n = Math.abs(Number(v) || 0); return '₹' + (n >= 1e5 ? (n / 1e5).toFixed(1) + 'L' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : Math.round(n)); };
  const dom = Math.max(1, Number(m.ranges.end.slice(8, 10))), dim = Number(ftMonthEnd_(m.ranges.monthKey + '-01').slice(8, 10));
  // Biggest sub-spends inside one category: "Groceries ₹15k (57%), Eating out ₹9.5k"
  const drivers = (list, cat, n) => {
    const by = {}; let tot = 0;
    list.forEach(r => { if (String(r.category).toLowerCase() !== String(cat).toLowerCase()) return; const k = r.subcategory || r.note || 'Other'; by[k] = (by[k] || 0) + r.amount; tot += r.amount; });
    const top = Object.keys(by).map(k => ({ name: k, amt: by[k] })).sort((a, b) => b.amt - a.amt).slice(0, n);
    return { tot: tot, top: top, text: top.map(t => t.name + ' ' + shortM(t.amt) + (tot > 0 && top.length > 1 ? ' (' + Math.round(t.amt / tot * 100) + '%)' : '')).join(', ') };
  };
  const hard = [], soft = [], byCatExcess = {};
  const bumpCat = (cat, amount, item) => { if (!byCatExcess[cat] || byCatExcess[cat].amount < amount) byCatExcess[cat] = Object.assign({ amount: amount }, item); };

  // 1) Fees & penalties: money paid for nothing
  const fees = rows.filter(r => FT_PENALTY_RE.test(text(r)) && !isProtected(r.category));
  if (fees.length) {
    const amt = fees.reduce((s, r) => s + r.amount, 0), names = fees.slice().sort((a, b) => b.amount - a.amount).slice(0, 2).map(r => (r.note || r.subcategory || r.category) + ' ' + shortM(r.amount)).join(', ');
    hard.push({ kind: 'hard', icon: '💸', title: 'Paid ' + money(amt) + ' in fees & penalties', amount: amt, detail: names + (fees.length > 2 ? ' +' + (fees.length - 2) + ' more' : ''), action: 'Set auto-pay or reminders; ask the bank to waive it' });
  }
  // 2) Possible double charges
  const dup = {};
  rows.forEach(r => { if (r.amount >= 100 && r.note) { const k = [r.date, r.amount, r.category.toLowerCase(), r.note.toLowerCase()].join('|'); (dup[k] = dup[k] || []).push(r); } });
  const dups = Object.keys(dup).filter(k => dup[k].length > 1).map(k => dup[k]);
  if (dups.length) {
    const amt = dups.reduce((s, g) => s + g[0].amount * (g.length - 1), 0), g0 = dups[0][0];
    hard.push({ kind: 'hard', icon: '🔁', title: 'Possible double charge: ' + trimLk_(g0.note || g0.category, 22), amount: amt, detail: dups.length > 1 ? dups.length + ' repeats, e.g. ' + shortM(g0.amount) + ' ×' + dup[[g0.date, g0.amount, g0.category.toLowerCase(), g0.note.toLowerCase()].join('|')].length + ' on ' + ftFmtDate_(g0.date, 'd MMM') : shortM(g0.amount) + ' entered ' + dups[0].length + ' times on ' + ftFmtDate_(g0.date, 'd MMM'), action: 'Check the statement; delete or dispute the repeat' });
  }
  // 3) Categories over their monthly plan (month to date) with a month-end projection
  m.categoryRows.filter(c => !c.positive && c.target > 0 && c.actual > c.target && !FT_PROTECTED_RE.test(c.category)).forEach(c => {
    const d = drivers(mrows, c.category, 2), proj = c.actual / dom * dim, weekly = c.target / dim * 7;
    bumpCat(c.category, c.actual - c.target, { kind: 'hard', icon: '🎯', title: c.category + ' is ' + money(c.actual - c.target) + ' over plan',
      detail: 'This month: ' + (d.text || money(c.actual)),
      action: 'Pace ' + shortM(proj) + ' vs ' + shortM(c.target) + ' plan' + (d.top.length ? '. Cap ' + trimLk_(d.top[0].name, 16) + ' first' : '') });
  });
  // 4) Category running well above its own usual level (this period vs recent average)
  const base = name => {
    if (m.ranges.period === 'daily') return prev ? Number((prev.categories || {})[name]) || 0 : null;
    const hist = m.trend.slice(0, -1).filter(b => !b.missing).map(b => Number((b.categories || {})[name]) || 0);
    return hist.length >= 2 ? hist.reduce((s, x) => s + x, 0) / hist.length : (prev ? Number((prev.categories || {})[name]) || 0 : null);
  };
  Object.keys(cur.categories).forEach(name => {
    if (isProtected(name) || byCatExcess[name]) return;
    const b = base(name), amt = cur.categories[name];
    if (b === null || !(b > 0)) return;
    const excess = amt - b;
    if (amt >= b * 1.4 && excess >= cur.expense * 0.04) {
      const d = drivers(rows, name, 2);
      bumpCat(name, excess, { kind: 'hard', icon: '📈', title: name + ' ran ' + shortM(excess) + ' above usual', detail: 'This period ' + shortM(amt) + ' vs usual ' + shortM(b) + (d.text ? ' · ' + d.text : ''), action: 'One-off? If not, hold it near ' + shortM(b) + ' next period' });
    }
  });
  Object.keys(byCatExcess).forEach(k => hard.push(byCatExcess[k]));
  const flagged = {}; Object.keys(byCatExcess).forEach(k => { flagged[k.toLowerCase()] = 1; });

  // Optional spend. Categories already shown above are skipped, so nothing is counted twice.
  const softRows = new Set(), periodDays = Math.max(1, ftDaysBetween_(m.ranges.start, m.ranges.end).length);
  const trimNote = amt => 'Trim 30% to save ≈ ' + shortM(amt * 0.3) + ' (≈ ' + shortM(amt * 0.3 / periodDays * 365) + ' a year)';
  const theme = (icon, title, pick, detailFn, action) => {
    const idx = []; rows.forEach((r, i) => { if (!flagged[String(r.category).toLowerCase()] && pick(r, i)) idx.push(i); });
    if (!idx.length) return;
    const amt = idx.reduce((s, i) => s + rows[i].amount, 0);
    if (amt < Math.max(300, cur.expense * 0.015)) return;
    idx.forEach(i => softRows.add(i));
    soft.push({ kind: 'soft', icon: icon, title: title.replace('%A', money(amt)), amount: amt, detail: detailFn(idx, amt), action: action(amt) });
  };
  theme('🍔', 'Eating out & delivery: %A', r => FT_EATOUT_RE.test(text(r)) && !isProtected(r.category),
    (idx, amt) => idx.length + ' orders · avg ' + shortM(amt / idx.length) + ' · ' + Math.round(amt / cur.expense * 100) + '% of spend', trimNote);
  theme('📺', 'Subscriptions: %A', r => FT_SUBS_RE.test(text(r)) && !isProtected(r.category),
    (idx, amt) => idx.length + ' payment' + (idx.length > 1 ? 's' : '') + ': ' + idx.slice(0, 3).map(i => trimLk_(rows[i].note || rows[i].subcategory || rows[i].category, 14)).join(', '),
    amt => 'Cancel what you did not use in 30 days (up to ≈ ' + shortM(amt / periodDays * 365) + ' a year)');
  theme('🛍️', 'Avoidable-category spend: %A', r => natureOf(r.category) === 'avoidable',
    (idx, amt) => Math.round(amt / cur.expense * 100) + '% of spend is in categories you marked avoidable', trimNote);
  const micro = {};
  rows.forEach((r, i) => { if (r.amount <= 500 && !isProtected(r.category) && !flagged[String(r.category).toLowerCase()] && !softRows.has(i)) { const k = r.category + '|' + (r.subcategory || r.note.toLowerCase().slice(0, 24)); (micro[k] = micro[k] || []).push(i); } });
  Object.keys(micro).map(k => micro[k]).filter(g => g.length >= 4).forEach(g => {
    const amt = g.reduce((s, i) => s + rows[i].amount, 0);
    if (amt < Math.max(400, cur.expense * 0.015)) return;
    const r0 = rows[g[0]];
    g.forEach(i => softRows.add(i));
    soft.push({ kind: 'soft', icon: '🪙', title: trimLk_(r0.subcategory || r0.note || r0.category, 20) + ' adds up: ' + money(amt), amount: amt, detail: g.length + ' small purchases, about ' + shortM(amt / g.length) + ' each', action: 'Give it a weekly cap; ' + trimNote(amt).toLowerCase().replace('trim 30% to save', 'saves') });
  });

  const specific = hard.filter(x => /^Paid |^Possible double/.test(x.title));
  const general = hard.filter(x => specific.indexOf(x) < 0).sort((a, b) => b.amount - a.amount);
  soft.sort((a, b) => b.amount - a.amount);
  const items = specific.concat(general.slice(0, Math.max(2, 4 - specific.length)), soft).slice(0, 5);
  let discretionary = 0; softRows.forEach(i => { discretionary += rows[i].amount; });
  const fixNow = hard.reduce((s, x) => s + x.amount, 0), trim = discretionary * 0.3;
  return { items: items, recoverable: fixNow, discretionary: discretionary, trimSave: trim, hardCount: hard.length, softCount: soft.length,
    totalSave: fixNow + trim, shareOfSpend: cur.expense > 0 ? (fixNow + trim) / cur.expense * 100 : null };
}
function trimLk_(s, n) { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/* ---------- debt overview (monthly report) ---------- */
function ftMonthsToPayoff_(balance, emi, ratePct) {
  if (!(balance > 0) || !(emi > 0)) return null;
  const r = (Number(ratePct) || 0) / 1200;
  if (r === 0) return Math.ceil(balance / emi);
  if (emi <= balance * r) return null;                       // EMI does not even cover interest
  return Math.ceil(-Math.log(1 - balance * r / emi) / Math.log(1 + r));
}
function buildDebt_(m) {
  const list = (m.snapshot.debtPosition || []).filter(d => d && Number(d.balance) > 0);
  if (!list.length) return null;
  const rows = list.map(d => {
    const stated = Number(d.monthsLeft) > 0 ? Number(d.monthsLeft) : null, est = ftMonthsToPayoff_(Number(d.balance), Number(d.emi), Number(d.rate));
    const months = stated !== null ? stated : est;
    return { name: String(d.name || 'Loan'), category: String(d.category || 'Other'), balance: Number(d.balance) || 0, emi: Number(d.emi) || 0, rate: Number(d.rate) || 0,
      months: months, estimated: stated === null && est !== null, noPayoff: months === null };
  }).sort((a, b) => b.balance - a.balance);
  const total = rows.reduce((s, r) => s + r.balance, 0), emi = rows.reduce((s, r) => s + r.emi, 0);
  const wRate = total > 0 ? rows.reduce((s, r) => s + r.rate * r.balance, 0) / total : 0;
  const byCat = {}; rows.forEach(r => { const c = byCat[r.category] || (byCat[r.category] = { name: r.category, balance: 0, emi: 0, count: 0, months: 0 }); c.balance += r.balance; c.emi += r.emi; c.count++; c.months = Math.max(c.months, r.months || 0); });
  const cats = Object.keys(byCat).map(k => byCat[k]).sort((a, b) => b.balance - a.balance);
  const longest = rows.reduce((mx, r) => Math.max(mx, r.months || 0), 0);
  const freeBy = longest > 0 ? ftFmtDate_(ftMonthStart_(m.today.slice(0, 7), longest), 'MMM yyyy') : '';
  const priciest = rows.slice().sort((a, b) => b.rate - a.rate)[0];
  return { rows: rows, total: total, emi: emi, wRate: wRate, cats: cats, longest: longest, freeBy: freeBy, priciest: priciest, asOf: m.generatedLabel };
}

/* ---------- required (fixed obligations) vs optional (discretionary) spending ---------- */
const FT_REQUIRED_RE = /\b(emi|loan|rent|insurance|premium|tax|tuition|school|mortgage|maintenance|electricity|utilities|utility|water|bills?)\b/i;
function ftIsRequired_(rows, name) {
  const key = String(name || '').trim().toLowerCase();
  if (FT_REQUIRED_RE.test(key)) return true;
  const r = (rows || []).find(x => String(x.category).trim().toLowerCase() === key);
  // A category whose plan equals its required amount has no discretionary headroom: it is a fixed commitment.
  return !!(r && r.hasBudget && !r.positive && r.nature === 'essential' && r.required > 0 && r.planned <= r.required * 1.05);
}

/* ---------- month progress (for plan pace) ---------- */
// Notes often repeat the subcategory and carry a trailing date; strip the date and keep only text that adds information.
function ftCleanNote_(note, name) {
  const n = String(note || '').replace(/\s*\d{1,2}[-\/]\d{1,2}([-\/]\d{2,4})?\s*$/, '').trim();
  if (!n || n.toLowerCase() === String(name || '').trim().toLowerCase() || String(name || '').toLowerCase().indexOf(n.toLowerCase()) >= 0) return '';
  return n;
}
function ftMonthProgress_(m) {
  const mk = m.ranges.monthKey, end = ftMonthEnd_(mk + '-01'), dim = Number(end.slice(8, 10)), t = String(m.today || '');
  const elapsed = !t || t >= end ? dim : (t.slice(0, 7) === mk ? Math.max(1, Number(t.slice(8, 10))) : dim);
  return { dim: dim, elapsed: elapsed, left: dim - elapsed, frac: elapsed / dim };
}

/* ---------- extra analytics for the deep dive ---------- */
function ftDaysBetween_(a, b) { const out = []; let k = a, guard = 0; while (k <= b && guard++ < 400) { out.push(k); k = ftAddDays_(k, 1); } return out; }

function buildInsights_(m) {
  const cur = m.current, prev = m.previousValid ? m.previous : null, r = m.ranges;
  const days = ftDaysBetween_(r.start, r.end), genKey = m.generated.getTime() ? dateKey_(m.generated) : '';
  const observed = days.filter(d => !genKey || d <= genKey);
  const isReq = name => ftIsRequired_(m.categoryRows, name), sumAmt = l => l.reduce((a2, t) => a2 + t.amount, 0);
  const optRows = (cur.expenseRows || []).filter(t => !isReq(t.category)), optByDay = {};
  optRows.forEach(t => { optByDay[t.date] = (optByDay[t.date] || 0) + t.amount; });
  const optExp = sumAmt(optRows), reqExp = Math.max(0, cur.expense - optExp), prevOpt = prev ? sumAmt((prev.expenseRows || []).filter(t => !isReq(t.category))) : null;
  const perDay = days.map(d => ({ date: d, value: Number(optByDay[d]) || 0 }));
  const avgDay = days.length ? optExp / days.length : 0, prevAvg = prevOpt !== null && days.length ? prevOpt / days.length : null;
  const peak = perDay.slice().sort((a, b) => b.value - a.value)[0];
  let rhythm;
  if (r.period === 'daily') {
    rhythm = { title: 'OPTIONAL SPEND BY DAY', bars: perDay.map(x => ({ label: ftFmtDate_(x.date, 'EEE'), sub: ftFmtDate_(x.date, 'd'), value: x.value, missing: !!genKey && x.date > genKey })) };
  } else {
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], sums = [0, 0, 0, 0, 0, 0, 0];
    perDay.forEach(x => { sums[(ftDow_(x.date) + 6) % 7] += x.value; });
    rhythm = { title: 'OPTIONAL SPEND BY WEEKDAY', bars: names.map((n, i) => ({ label: n, sub: '', value: sums[i], missing: false })) };
  }
  const maxBar = Math.max.apply(null, rhythm.bars.map(b => b.value).concat([0]));
  rhythm.bars.forEach(b => { b.hi = maxBar > 0 && b.value === maxBar; });
  const topTxns = optRows.slice().sort((a, b) => b.amount - a.amount).slice(0, 5)
    .map(t => ({ date: t.date, label: t.note || t.subcategory || t.category, category: t.category, amount: t.amount, share: optExp > 0 ? t.amount / optExp * 100 : 0 }));
  const cats = Object.entries(cur.categories).filter(e => e[1] > 0 && !isReq(e[0])).sort((a, b) => b[1] - a[1]);
  const shares = cats.slice(0, 6).map(e => ({ name: e[0], amount: e[1], pct: cur.expense > 0 ? e[1] / cur.expense * 100 : 0 }));
  const rest = cats.slice(6).reduce((s, e) => s + e[1], 0);
  if (rest > 0) shares.push({ name: 'Other', amount: rest, pct: cur.expense > 0 ? rest / cur.expense * 100 : 0 });
  if (reqExp > 0) shares.push({ name: 'Required', amount: reqExp, pct: cur.expense > 0 ? reqExp / cur.expense * 100 : 0, required: true });
  return { optExp: optExp, reqExp: reqExp, days: days.length, avgDay: avgDay, avgDelta: prevAvg !== null ? ftPct_(avgDay, prevAvg) : null, peak: peak && peak.value > 0 ? peak : null,
    noSpendDays: observed.filter(d => !(optByDay[d] > 0)).length, observedDays: observed.length, rhythm: rhythm, topTxns: topTxns, shares: shares };
}

/* ---------- deep dive (5) ---------- */
function buildDeepDive_(m) {
  const cur = m.current, prev = m.previousValid ? m.previous : null;
  const optTotal = Object.entries(cur.categories).filter(e => e[1] > 0 && !ftIsRequired_(m.categoryRows, e[0])).reduce((a2, e) => a2 + e[1], 0);
  return Object.entries(cur.categories).filter(e => e[1] > 0 && !ftIsRequired_(m.categoryRows, e[0])).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => {
    const name = e[0], amt = e[1], key = name.trim().toLowerCase();
    const all = Object.entries((cur.subcategories || {})[key] || {}).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const subs = all.slice(0, 4).map(x => {
      const before = prev ? Number((((prev.subcategories || {})[key] || {})[x[0]])) || 0 : null;
      const notes = Object.entries(((((cur.subcategoryCommentDetails || {})[key] || {})[x[0]]) || {}))
        .sort((a, b) => (Number(b[1] && b[1].amount) || 0) - (Number(a[1] && a[1].amount) || 0));
      return { name: x[0] === FT_NO_SUB ? 'No subcategory' : x[0], amount: x[1], share: amt > 0 ? x[1] / amt * 100 : 0,
        deltaPct: before !== null && before > 0 ? ftPct_(x[1], before) : null, isNew: before === 0, note: notes.length ? ftCleanNote_(notes[0][0], x[0]) : '' };
    });
    const rest = all.slice(4);
    const rowsOf = (cur.expenseRows || []).filter(t => String(t.category || '').trim().toLowerCase() === key), big = rowsOf.slice().sort((a, b) => b.amount - a.amount)[0];
    const nDays = Math.max(1, ftDaysBetween_(m.ranges.start, m.ranges.end).length);
    return { optShare: optTotal > 0 ? amt / optTotal * 100 : 0, name: name, txns: rowsOf.length, perDay: amt / nDays, largest: big ? { label: ftCleanNote_(big.note, '') || big.subcategory || big.category, amount: big.amount } : null, amount: amt, share: cur.expense > 0 ? amt / cur.expense * 100 : 0,
      deltaPct: prev ? ftPct_(amt, Number((prev.categories || {})[name]) || 0) : null, isNew: !!prev && !(Number((prev.categories || {})[name]) > 0),
      subs: subs, otherAmount: rest.reduce((s, x) => s + x[1], 0), otherCount: rest.length,
      spark: m.trend.map(b => b.missing ? null : Number((b.categories || {})[name]) || 0), sparkFrom: m.trend.length ? m.trend[0].label : '', sparkTo: m.trend.length ? m.trend[m.trend.length - 1].label : '' };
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
    if (m.debt && m.debt.priciest && m.debt.priciest.rate > 0) out.push('Debt: ' + money(m.debt.total) + ' is pending across ' + m.debt.rows.length + ' loan' + (m.debt.rows.length > 1 ? 's' : '') + (m.debt.freeBy ? ', debt-free by about ' + m.debt.freeBy : '') + '. Any extra cash is best used on ' + m.debt.priciest.name + ' (' + m.debt.priciest.rate + '% interest).');
    else if (cur.net > 0) out.push('Allocate the ' + money(cur.net) + ' surplus on purpose: emergency reserve first, then the highest-rate loan or a named goal.');
  }
  const lk = (m.leaks && m.leaks.items || [])[0];
  if (lk) out.unshift('Biggest leak: ' + lk.title + '. ' + lk.action + '.');
  return out.filter(Boolean).slice(0, p === 'monthly' ? 5 : 4);
}

/* ---------- model ---------- */
function buildReportModel_(period, snapshot, now) {
  const today = dateKey_(now);
  const ranges = getReportRanges_(period, today, Number(Utilities.formatDate(now, FT_TZ, 'HH')));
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
  // Also stale when the snapshot was taken before the reported window ended (it cannot contain the whole window).
  const stale = ageHours > FT_STALE_HOURS[period] || (!!genKey && genKey < ranges.end);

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
  // Transfers are shown for transparency only: the app already excludes them from every total.
  const trWin = (snapshot.transferRecords || []).filter(t => t && t.date >= ranges.start && t.date <= ranges.end);
  model.transfers = { count: trWin.length + (current.transfersExcluded ? current.transfersExcluded.count : 0), amount: trWin.reduce((s, t) => s + (Number(t.amount) || 0), 0) + (current.transfersExcluded ? current.transfersExcluded.amount : 0) };
  model.lastDay = period === 'daily' ? summarizePeriod_(snapshot, ranges.end, ranges.end, true) : null;
  // Totals check: the app sends its own month-to-date totals; they must equal what this report derives from the history it sent.
  model.recon = null;
  const rc = snapshot.reconciliation;
  if (rc && rc.month && Array.isArray(snapshot.historyRecords) && snapshot.historyRecords.length) {
    const chk = summarizePeriod_(snapshot, rc.month + '-01', rc.through, true);
    const di = chk.income - (Number(rc.income) || 0), de = chk.expense - (Number(rc.expense) || 0);
    model.recon = { ok: Math.abs(di) < 1 && Math.abs(de) < 1, incomeDiff: di, expenseDiff: de };
    if (!model.recon.ok) Logger.log('RECONCILIATION MISMATCH vs app totals for ' + rc.month + ': income ' + di + ', expense ' + de + (snapshot.historyTruncated ? ' (history truncated)' : ''));
  }
  model.alert = buildAlert_(model);
  model.leaks = buildLeaks_(model);
  model.insights = buildInsights_(model);
  model.debt = period === 'monthly' ? buildDebt_(model) : null;
  model.deepDive = buildDeepDive_(model);
  model.takeaways = buildTakeaways_(model);
  model.footer = 'Data as of ' + (generated.getTime() ? Utilities.formatDate(generated, FT_TZ, 'd MMM, hh:mm a') + ' IST' : 'unknown time') +
    ' · Transfers excluded · Category status = month-to-date vs ' + (categoryRows.carriedFrom ? 'plan carried from ' + categoryRows.carriedFrom : 'monthly plan') + ' · Not bank-reconciled' + (snapshot.historyTruncated ? ' · Older history truncated' : '');
  return model;
}

/* ---------- send ---------- */
function runFinTrackReport_(period, evt) {
  const isTrigger = !!(evt && evt.triggerUid);
  Logger.log(period + ' report invoked by ' + (isTrigger ? 'trigger ' + evt.triggerUid : 'manual run') + ' at ' + Utilities.formatDate(new Date(), FT_TZ, 'yyyy-MM-dd HH:mm') + ' IST.');
  const props0 = PropertiesService.getScriptProperties();
  const note = outcome => { try { props0.setProperty(FT_PROP_LASTRUN_PREFIX + period, JSON.stringify({ at: Date.now(), trigger: isTrigger, outcome: String(outcome).slice(0, 300) })); } catch (_) {} };
  try { note('started'); note(runFinTrackReportCore_(period, evt) || 'finished'); }
  catch (err) {
    note('ERROR: ' + String(err && err.message || err));
    // A scheduled run that fails is otherwise invisible. Tell the owner why, then rethrow so it shows in Executions.
    if (isTrigger) {
      try {
        const to = Session.getEffectiveUser().getEmail();
        if (to) MailApp.sendEmail({ to: to, subject: 'FinTrack ' + period + ' email was NOT sent', body: 'The scheduled ' + period + ' FinTrack email failed at ' + Utilities.formatDate(new Date(), FT_TZ, 'd MMM yyyy HH:mm') + ' IST.\n\nReason: ' + String(err && err.message || err) + '\n\nOpen FinTrack to publish a fresh snapshot, or run diagnoseFinTrackSchedule() in Apps Script.' });
      } catch (_) {}
    }
    throw err;
  }
}

function runFinTrackReportCore_(period, evt) {
  const props = PropertiesService.getScriptProperties();
  const cfg = period === 'daily'
    ? JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}')
    : ((JSON.parse(props.getProperty(FT_PROP_MULTI_CONFIG) || '{}').schedules || {})[period] || {});
  if (!cfg.enabled) { Logger.log(period + ' report paused; skipped.'); return 'skipped: report is paused'; }
  const recipients = [...new Set((cfg.recipients || []).map(x => String(x).trim().toLowerCase()).filter(validEmail_))];
  if (!recipients.length) throw new Error('No valid recipients configured for the ' + period + ' report.');

  // A trigger firing twice must not mail twice. Manual runs (no trigger event) always send.
  const lastKey = FT_PROP_LASTSENT_PREFIX + period;
  if (evt && evt.triggerUid) {
    const last = Number(props.getProperty(lastKey)) || 0;
    if (Date.now() - last < FT_DUPLICATE_GUARD_MS) { Logger.log(period + ' report already sent ' + Math.round((Date.now() - last) / 60000) + ' min ago; duplicate trigger skipped.'); return 'skipped: already sent ' + Math.round((Date.now() - last) / 60000) + ' min earlier'; }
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
  if (sent && evt && evt.triggerUid) props.setProperty(lastKey, String(Date.now()));
  Logger.log(period + ' report: sent ' + sent + '/' + recipients.length + '; range ' + model.ranges.start + '..' + model.ranges.end + '; snapshot age ' + (isFinite(model.ageHours) ? model.ageHours.toFixed(1) : 'unknown') + ' h.');
  if (failed.length) throw new Error(sent + ' of ' + recipients.length + ' sent. Failed: ' + failed.join(' | '));
  return 'sent ' + sent + '/' + recipients.length;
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
  // The slide page can be wider than the drawn content (a default Slides page is 720pt wide, the content is 480pt).
  // frac = content width / page width. The image is enlarged and shifted inside an overflow:hidden box so the empty
  // side margins are cropped and the content fills the email width. Clients that ignore overflow simply show the full image.
  const f = Math.min(1, Math.max(0.4, Number(images.contentFrac) || 1));
  const crop = f < 0.985;
  const imgStyle = crop
    ? 'display:block;border:0;height:auto;max-width:none;width:' + (100 / f).toFixed(2) + '%;margin-left:-' + (((1 / f) - 1) / 2 * 100).toFixed(2) + '%'
    : 'display:block;width:100%;height:auto;border:0';
  const img = key ? '<div style="width:100%;overflow:hidden;border-radius:10px"><img src="cid:' + key + '" alt="FinTrack financial dashboard" width="720" style="' + imgStyle + '"></div>' : '';
  return '<!doctype html><html><body style="margin:0;padding:4px;background:#070b16;font-family:Arial,Helvetica,sans-serif"><div style="max-width:720px;margin:0 auto">' + img +
    '<div style="font-size:12px;color:#8d9bc0;line-height:1.5;padding:8px 4px 0">' + html_(images.textSummary || '') + '</div></div></body></html>';
}

function ftLargerThumbUrl_(url) {
  // Slides thumbnail URLs (lh3.googleusercontent.com) accept a size suffix/param; only rewrite one that is already present.
  const to = 2400;
  if (/([?&]sz=w)\d+/i.test(url)) return url.replace(/([?&]sz=w)\d+/i, '$1' + to);
  if (/=w\d{3,4}(?=$|[-?&])/i.test(url)) return url.replace(/=w\d{3,4}(?=$|[-?&])/i, '=w' + to);
  if (/=s\d{3,4}(?=$|[-?&])/i.test(url)) return url.replace(/=s\d{3,4}(?=$|[-?&])/i, '=s' + to);
  return url;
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
    slide.getBackground().setSolidFill(FT_THEME.bg);
    const layout = drawDashboard_(slide, pres.getPageWidth(), pres.getPageHeight(), model);
    pres.saveAndClose();

    const auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
    const metaUrl = 'https://slides.googleapis.com/v1/presentations/' + encodeURIComponent(presId) + '/pages/' + encodeURIComponent(slide.getObjectId()) + '/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE';
    const meta = UrlFetchApp.fetch(metaUrl, { headers: auth, muteHttpExceptions: true });
    if (meta.getResponseCode() < 200 || meta.getResponseCode() >= 300) throw new Error('Slides thumbnail API failed (' + meta.getResponseCode() + '): ' + meta.getContentText().slice(0, 300));
    const info = JSON.parse(meta.getContentText());
    if (!info.contentUrl) throw new Error('Slides thumbnail response did not include contentUrl.');
    // Only send the OAuth token to Google-owned hosts.
    const trusted = /^https:\/\/[a-z0-9.-]+\.(googleusercontent|googleapis|google)\.com\//i.test(info.contentUrl);
    let img = UrlFetchApp.fetch(info.contentUrl, { headers: trusted ? auth : {}, muteHttpExceptions: true });
    if (img.getResponseCode() < 200 || img.getResponseCode() >= 300) throw new Error('Dashboard PNG download failed (' + img.getResponseCode() + ').');
    // Sharper image: when the thumbnail URL carries a width parameter, ask for a larger render. Falls back silently.
    try {
      const bigUrl = trusted ? ftLargerThumbUrl_(info.contentUrl) : '';
      if (bigUrl && bigUrl !== info.contentUrl) {
        const big = UrlFetchApp.fetch(bigUrl, { headers: auth, muteHttpExceptions: true });
        if (big.getResponseCode() >= 200 && big.getResponseCode() < 300 && big.getBlob().getBytes().length > img.getBlob().getBytes().length) { img = big; Logger.log('Dashboard image: using the larger render.'); }
      }
    } catch (err) { Logger.log('Larger dashboard render skipped: ' + err); }
    const key = 'fintrackDashboard1', inlineImages = {};
    inlineImages[key] = img.getBlob().setName(key + '.png').setContentType('image/png');
    const s = model.current, m = model.money;
    return { inlineImages: inlineImages, keys: [key], contentFrac: layout.frac,
      textSummary: model.title + ' · ' + model.rangeLabel + '. Income ' + m(s.income) + ', expenses ' + m(s.expense) + ', net ' + m(s.net) + '.' };
  } finally {
    if (presId) { try { DriveApp.getFileById(presId).setTrashed(true); } catch (err) { Logger.log('Temporary dashboard cleanup warning: ' + err); } }
  }
}

/* ====================== dashboard renderer (Slides shapes -> PNG) ====================== */
const FT_THEME = { bg: '#0a0f1f', card: '#121a30', card2: '#18223d', line: '#26325a', text: '#f1f5ff', muted: '#8d9bc0', dim: '#5f6d94', track: '#232e52',
  inc: '#2dd4a0', exp: '#ff6b86', net: '#a78bfa', amber: '#fbbf24', sky: '#38bdf8', orange: '#fb923c' };
const FT_PALETTE = ['#38bdf8', '#fb923c', '#a78bfa', '#2dd4a0', '#f472b6', '#fbbf24', '#64748b'];
const FT_FONT = 'Roboto';

function ftMix_(a, b, t) {
  const pa = [1, 3, 5].map(i => parseInt(a.substr(i, 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.substr(i, 2), 16));
  return '#' + pa.map((v, i) => ('0' + Math.round(v + (pb[i] - v) * t).toString(16)).slice(-2)).join('');
}

/* Drawing target that writes real Slides shapes, scaled uniformly (k) into the template page. */
function ftSlidesTarget_(slide, k, offX) {
  const SA = SlidesApp, X = v => offX + v * k, Y = v => v * k, S = v => v * k;
  const style = (sh, fill, border, bw) => {
    sh.getFill().setSolidFill(fill);
    if (border) { sh.getBorder().getLineFill().setSolidFill(border); sh.getBorder().setWeight(bw || 0.75); } else sh.getBorder().setTransparent();
  };
  return {
    rect(x, y, w, h, fill, o) {
      o = o || {};
      // Slides rounds corners at ~17% of the short side, so only small shapes are rounded.
      const round = o.round && Math.min(w, h) <= 48;
      const sh = slide.insertShape(round ? SA.ShapeType.ROUND_RECTANGLE : SA.ShapeType.RECTANGLE, X(x), Y(y), S(w), Math.max(0.5, S(h)));
      style(sh, fill, o.border, o.bw); return sh;
    },
    ell(cx, cy, r, fill, border) { const sh = slide.insertShape(SA.ShapeType.ELLIPSE, X(cx - r), Y(cy - r), S(r * 2), S(r * 2)); style(sh, fill, border, 0.75); return sh; },
    line(x1, y1, x2, y2, color, w) { const l = slide.insertLine(SA.LineCategory.STRAIGHT, X(x1), Y(y1), X(x2), Y(y2)); l.getLineFill().setSolidFill(color); l.setWeight(Math.max(0.5, (w || 1.5) * k)); return l; },
    text(x, y, w, h, str, size, color, bold, align, top) {
      // Text boxes carry 7.2pt / 3.6pt insets; widen the box so the glyphs sit exactly inside x..x+w.
      const sh = slide.insertTextBox(String(str == null ? '' : str), X(x - 7.2), Y(y - 3.6), S(w + 14.4), S(h + 7.2));
      sh.setContentAlignment(top ? SA.ContentAlignment.TOP : SA.ContentAlignment.MIDDLE);
      const t = sh.getText(), st = t.getTextStyle();
      st.setFontFamily(FT_FONT); st.setFontSize(Math.max(4, Math.max(size || 10, 8.8) * k)); st.setForegroundColor(color || FT_THEME.text); st.setBold(!!bold);
      if (align) { const PA = SA.ParagraphAlignment; t.getParagraphStyle().setParagraphAlignment(align === 'END' ? PA.END : align === 'CENTER' ? PA.CENTER : PA.START); }
      return sh;
    }
  };
}
function ftNullTarget_() { const n = () => null; return { rect: n, ell: n, line: n, text: n }; }

const FT_W = 480;
function measureDashboard_(m) { return Math.ceil(paintDashboard_(ftNullTarget_(), m)); }

function drawDashboard_(slide, pageW, pageH, m) {
  const natural = measureDashboard_(m);
  const k = Math.min(pageW / FT_W, pageH / natural), frac = Math.min(1, FT_W * k / pageW);
  Logger.log('Dashboard layout: template ' + Math.round(pageW) + 'x' + Math.round(pageH) + ' pt; content ' + FT_W + 'x' + natural + ' pt; scale ' + k.toFixed(2) +
    (k < 0.95 ? ' WARNING: content is shrunk — set the template page to ' + FT_W + ' x ' + natural + ' pt (File > Page setup > Custom) for full-size text' : '') +
    (pageH > natural * k * 1.08 ? ' NOTE: template is taller than needed; the bottom ' + Math.round(pageH - natural * k) + ' pt will be empty' : '') +
    (frac < 0.985 ? ' NOTE: template is ' + Math.round(pageW) + ' pt wide but content is ' + Math.round(FT_W * k) + ' pt; the email crops the empty sides automatically. For the sharpest image set the template width to ' + FT_W + ' pt.' : ''));
  paintDashboard_(ftSlidesTarget_(slide, k, (pageW - FT_W * k) / 2), m);
  return { natural: natural, k: k, frac: frac };
}

function paintDashboard_(P, m) {
  const T = FT_THEME, W = FT_W, M = 16, G = 10, UW = W - M * 2, A = { S: 'START', E: 'END', C: 'CENTER' };
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null;
  const trim = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const short = v => { const n = Math.abs(Number(v) || 0); return n >= 1e7 ? (n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? (n / 1e5).toFixed(1) + 'L' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(Math.round(n)); };
  const sgn = v => (v > 0 ? '+' : v < 0 ? '-' : '') + short(v);
  const panel = (x, y, w, h, accent, fill) => { P.rect(x, y, w, h, fill || T.card, { border: T.line }); if (accent) P.rect(x, y, w, 3, accent); };
  const chip = (x, y, w, h, fill, label, color, size) => { P.rect(x, y, w, h, fill, { round: true }); P.text(x, y, w, h, label, size || 7.6, color, true, A.C); };
  const deltaChip = (x, y, w, pct, upIsBad) => {
    if (pct === null || pct === undefined) return;
    const bad = upIsBad ? pct > 5 : pct < -5, good = upIsBad ? pct < -5 : pct > 5;
    chip(x, y, w, 15, bad ? '#45192a' : good ? '#0f3b30' : T.track, ftArrow_(pct), bad ? T.exp : good ? T.inc : T.muted, 8);
  };
  const head = (x, y, w, title, color, right) => {
    P.text(x + 12, y + 8, w * 0.62, 18, title, 10.5, color || T.text, true, A.S);
    if (right) P.text(x + w * 0.5, y + 8, w * 0.5 - 12, 18, right, 8.4, T.muted, false, A.E);
  };
  let y = 0;

  /* ---------- hero header (gradient built from strips) ---------- */
  const HDR = 84, N = 36;
  for (let i = 0; i < N; i++) P.rect(i * W / N, 0, W / N + 0.8, HDR, ftMix_('#4c1d95', '#0e7490', i / (N - 1)));
  P.rect(0, HDR, W, 3, T.amber);
  P.text(M, 14, 360, 14, '📊  FINTRACK', 8.6, '#c7d2fe', true, A.S);
  P.text(M, 26, 450, 32, m.title, 21, '#ffffff', true, A.S);
  P.text(M, 62, 200, 14, 'Updated ' + m.generatedLabel + ' IST', 8, '#c7d2fe', false, A.S);
  chip(W - M - 236, 60, 236, 18, '#1e1b4b', '🗓️  ' + m.rangeLabel, '#ffffff', 8.6);
  y = HDR + 3 + G + 2;

  const dInc = prev ? ftPct_(cur.income, prev.income) : null, dExp = prev ? ftPct_(cur.expense, prev.expense) : null;
  const has = cur.count > 0, mt = m.mtd, isMonthly = m.ranges.period === 'monthly';

  /* ---------- 1. KPI dashboard (income / spent / net + savings bar) ---------- */
  {
    const pr = cur.income > 0 ? cur.net / cur.income * 100 : null, tf = m.transfers, rc = m.recon;
    const kH = 148;
    panel(M, y, UW, kH, T.net);
    head(M, y, UW, '📊  KPI DASHBOARD', T.text, { daily: 'this window', weekly: 'this week', biweekly: 'this fortnight', monthly: 'this month' }[m.ranges.period] || '');
    const tw = (UW - 24 - 16) / 3;
    [['INCOME', cur.income, T.inc, dInc, false, '#0f3b30'], ['SPENT', cur.expense, T.exp, dExp, true, '#45192a'], ['NET', cur.net, cur.net >= 0 ? T.inc : T.exp, null, false, cur.net >= 0 ? '#0f3b30' : '#45192a']].forEach((k, i) => {
      const kx = M + 12 + i * (tw + 8), ky = y + 34;
      P.rect(kx, ky, tw, 62, T.card2, { round: true, border: T.line }); P.rect(kx + 8, ky + 8, 14, 3, k[2]);
      P.text(kx + 4, ky + 11, tw - 8, 12, k[0], 7.4, T.muted, true, A.S);
      P.text(kx + 4, ky + 23, tw - 8, 22, has ? money(k[1]) : '—', 13.5, k[2], true, A.S);
      if (k[3] !== null && k[3] !== undefined) {
        const bad = k[4] ? k[3] > 5 : k[3] < -5, good = k[4] ? k[3] < -5 : k[3] > 5;
        chip(kx + 10, ky + 44, 50, 13, bad ? '#45192a' : good ? '#0f3b30' : T.track, ftArrow_(k[3]), bad ? T.exp : good ? T.inc : T.muted, 7.4);
        P.text(kx + 62, ky + 43, tw - 64, 14, 'vs ' + trim(m.ranges.comparisonLabel, 14), 6.8, T.dim, false, A.S);
      } else if (i === 2 && pr !== null) {
        chip(kx + 10, ky + 44, 62, 13, k[5], pr >= 0 ? 'Saved ' + Math.round(pr) + '%' : (pr <= -300 ? 'Over by ' + short(-cur.net) : 'Overspent ' + Math.abs(Math.round(pr)) + '%'), k[2], 7.4);
      }
    });
    const spentPct = cur.income > 0 ? Math.min(100, cur.expense / cur.income * 100) : (cur.expense > 0 ? 100 : 0), by = y + 34 + 62 + 8;
    P.text(M + 12, by, UW - 24, 12, cur.income > 0 ? (cur.expense >= cur.income * 3 ? 'Spent ' + (cur.expense / cur.income).toFixed(1) + '× your income (' + short(cur.expense - cur.income) + ' more than earned)' : cur.expense > cur.income ? 'Spent ' + Math.round(cur.expense / cur.income * 100) + '% of income (' + short(cur.expense - cur.income) + ' over)' : 'Spent ' + Math.round(cur.expense / cur.income * 100) + '% of income') + (isMonthly ? '' : '   ·   Month so far: ' + short(mt.income) + ' in · ' + short(mt.expense) + ' out · net ' + sgn(mt.net)) : 'No income in this window', 7.8, T.muted, false, A.S);
    P.rect(M + 12, by + 16, UW - 24, 7, T.track, { round: true });
    if (spentPct > 0) P.rect(M + 12, by + 16, Math.max(6, (UW - 24) * spentPct / 100), 7, cur.expense > cur.income ? T.exp : spentPct > 80 ? T.amber : T.inc, { round: true });
    const fy = by + 28;
    P.text(M + 12, fy, UW / 2 - 12, 12, '🔁 ' + (tf.count ? tf.count + ' transfer' + (tf.count > 1 ? 's' : '') + ' (' + short(tf.amount) + ') excluded' : 'No transfers in this window'), 7.2, T.muted, false, A.S);
    P.text(M + UW / 2, fy, UW / 2 - 12, 12, rc ? (rc.ok ? '✓ Matches your FinTrack app' : '⚠ Differs from app by ' + money(Math.abs(rc.incomeDiff) + Math.abs(rc.expenseDiff))) : 'Not cross-checked (older snapshot)', 7.2, rc ? (rc.ok ? T.inc : T.amber) : T.dim, true, A.E);
    y += kH + G;
  }

  /* ---------- 2. accounts ---------- */
  const MAX_ACC = 18, accounts = m.accounts, accShown = accounts.slice(0, MAX_ACC), accHidden = accounts.length - accShown.length;
  const aCols = 3, aRows = Math.max(1, Math.ceil(accShown.length / aCols)), aH = 42 + aRows * 44 + (accHidden > 0 ? 14 : 0);
  const total = accounts.reduce((s, a) => s + a.balance, 0);
  panel(M, y, UW, aH, T.inc);
  head(M, y, UW, '🏦  ACCOUNT BALANCES  (' + accounts.length + ')', T.text);
  chip(M + UW - 232, y + 9, 220, 22, total < 0 ? '#45192a' : '#0f3b30', '💰 Consolidated  ' + money(total), total < 0 ? T.exp : T.inc, 10);
  if (!accShown.length) P.text(M + 12, y + 42, UW - 24, 20, 'No account balances in the snapshot.', 9, T.muted, false, A.S);
  const aw = (UW - 24 - (aCols - 1) * 8) / aCols;
  accShown.forEach((a, i) => {
    const ax = M + 12 + (i % aCols) * (aw + 8), ay = y + 40 + Math.floor(i / aCols) * 44, ic = accountIcon_(a.name);
    P.rect(ax, ay, aw, 38, T.card2, { round: true, border: T.line }); P.rect(ax, ay + 6, 3, 26, ic[1]);
    P.text(ax + 9, ay + 2, aw - 12, 15, ic[0] + ' ' + trim(a.name, 16), 8.4, T.muted, true, A.S);
    P.text(ax + 9, ay + 17, aw - 14, 19, money(a.balance), 10.5, a.balance < 0 ? T.exp : T.text, true, A.S);
  });
  if (accHidden > 0) P.text(M + 12, y + aH - 16, UW - 24, 12, '+ ' + accHidden + ' more accounts included in the consolidated balance', 7, T.muted, false, A.E);
  y += aH + G;

  /* ---------- 3. cash-flow graph: full width, compact, with a scale ---------- */
  {
    const tr = m.trend, live = tr.filter(r => !r.missing), anyInc = live.some(r => r.income > 0);
    const chH = 172, GX = 30;
    panel(M, y, UW, chH, T.sky);
    head(M, y, UW, '📈  CASH FLOW', T.text);
    const lx = M + UW - 156;
    P.rect(lx, y + 14, 8, 8, T.inc, { round: true }); P.text(lx + 11, y + 10, 40, 16, 'Income', 7.6, T.muted, false, A.S);
    P.rect(lx + 56, y + 14, 8, 8, T.exp, { round: true }); P.text(lx + 67, y + 10, 36, 16, 'Spent', 7.6, T.muted, false, A.S);
    const spendVals = live.map(r => r.expense), peakV = Math.max(0, ...spendVals), peakB = live.find(r => r.expense === peakV && peakV > 0);
    const avgV = live.length ? spendVals.reduce((a2, b2) => a2 + b2, 0) / live.length : 0, hasAvg = live.length >= 3 && avgV > 0;
    const unit = { daily: 'day', weekly: 'week', biweekly: 'period', monthly: 'month' }[m.ranges.period] || 'period';
    P.text(M + 12, y + 26, UW - 24, 14, live.length ? 'Avg spend ' + short(avgV) + ' per ' + unit + (peakB ? '   ·   Peak ' + trim(peakB.label, 10) + ' ' + short(peakV) : '') + (hasAvg ? '   ·   - - - average' : '') : 'No history yet', 7.8, T.muted, false, A.S);
    const px = M + 12 + GX, pw = UW - 24 - GX - 2, baseY = y + chH - 34, topY = y + 50, plotH = baseY - topY;
    const rawMax = Math.max(1, ...live.map(r => Math.max(r.income, r.expense))) * 1.04, pow = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const maxV = pow * ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(st => st * pow >= rawMax) || 10);
    [1, 0.5].forEach(f => { const gy = baseY - f * plotH; P.rect(px, gy, pw, 0.5, T.line); P.text(M + 6, gy - 7, GX - 2, 12, short(maxV * f), 6.6, T.dim, false, A.E); });
    P.rect(px, baseY, pw, 0.8, T.dim);
    const slot = pw / tr.length, bw = anyInc ? Math.min(16, Math.max(6, Math.floor(slot * 0.3))) : Math.min(22, Math.max(8, Math.floor(slot * 0.45))), gp = anyInc ? 4 : 0, dim = c => ftMix_(c, T.card, 0.42);
    if (hasAvg) { const ay = baseY - avgV / maxV * plotH; for (let dx = px; dx < px + pw - 4; dx += 7) P.rect(dx, ay, 3.5, 0.9, T.amber); }
    P.text(M + 6, baseY + 14, GX - 2, 12, 'Net', 6.8, T.dim, true, A.E);
    tr.forEach((r, i) => {
      const mid = px + i * slot + slot / 2;
      if (r.missing) P.text(px + i * slot, baseY - 16, slot, 12, 'n/a', 7, T.dim, false, A.C);
      else {
        const ih = r.income > 0 ? Math.max(3, Math.round(r.income / maxV * plotH)) : 0, eh = r.expense > 0 ? Math.max(3, Math.round(r.expense / maxV * plotH)) : 0;
        const ex = anyInc ? mid + gp / 2 : mid - bw / 2, ix = mid - bw - gp / 2, isPeak = !!peakB && r === peakB;
        if (ih) P.rect(ix, baseY - ih, bw, ih, T.inc, { round: true });
        if (eh) P.rect(ex, baseY - eh, bw, eh, isPeak ? T.exp : dim(T.exp), { round: true });
        else P.rect(ex, baseY - 2, bw, 2, T.dim);
        if (eh && (isPeak || tr.length <= 7)) P.text(ex + bw / 2 - 22, baseY - eh - 12, 44, 12, short(r.expense), 6.8, isPeak ? T.exp : T.muted, true, A.C);
        if (ih && tr.length <= 6) P.text(ix + bw / 2 - 22, baseY - ih - 12, 44, 12, short(r.income), 6.8, T.inc, true, A.C);
        P.text(px + i * slot, baseY + 14, slot, 12, sgn(r.net), 7, r.net >= 0 ? T.inc : T.exp, true, A.C);
      }
      P.text(px + i * slot - 2, baseY + 2, slot + 4, 12, trim(r.label, 10), 7.2, T.muted, false, A.C);
    });
    y += chH + G;
  }

  /* ---------- 4. alert ---------- */
  const al = m.alert, alH = 38 + al.lines.length * 24;
  P.rect(M, y, UW, alH, al.bg, { border: al.border }); P.rect(M, y, 5, alH, al.accent);
  P.text(M + 18, y + 8, UW - 30, 18, al.badge, 11, al.fg, true, A.S);
  al.lines.forEach((ln, i) => {
    const ly = y + 33 + i * 24;
    chip(M + 18, ly + 1, 86, 16, al.accent, ln.tag, '#0a0f1f', 7);
    P.text(M + 114, ly, UW - 128, 18, trim(ln.text, 118), 9.6, al.body, false, A.S);
  });
  y += alH + G;


  /* ---------- 3b. debt overview (monthly only) ---------- */
  if (m.debt) {
    const D = m.debt, MAXD = 10, dr = D.rows.slice(0, MAXD), dHidden = D.rows.length - dr.length;
    const dH = 40 + 74 + dr.length * 46 + (dHidden > 0 ? 16 : 0) + 8;
    panel(M, y, UW, dH, T.orange);
    head(M, y, UW, '🧾  DEBT OVERVIEW', T.text, 'as of ' + D.asOf);
    const kw = (UW - 24 - 24) / 4;
    [['TOTAL PENDING', money(D.total), T.exp], ['MONTHLY EMIs', money(D.emi), T.amber], ['AVG INTEREST', D.wRate.toFixed(1) + '%', T.text], ['DEBT-FREE BY', D.freeBy || '—', T.inc]].forEach((k, i) => {
      const kx = M + 12 + i * (kw + 8);
      P.rect(kx, y + 38, kw, 38, T.card2, { round: true, border: T.line });
      P.text(kx + 8, y + 41, kw - 16, 11, k[0], 6.6, T.muted, true, A.S); P.text(kx + 8, y + 53, kw - 16, 20, k[1], 12, k[2], true, A.S);
    });
    // pending balance by loan category
    let sx = M + 12; const IWd = UW - 24;
    D.cats.forEach((c, i) => { const w = Math.max(2, IWd * c.balance / D.total); P.rect(sx, y + 84, w, 12, FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)]); sx += w; });
    D.cats.slice(0, 4).forEach((c, i) => {
      const lx = M + 12 + i * (IWd / 4);
      P.ell(lx + 4, y + 108, 3.5, FT_PALETTE[i]); P.text(lx + 11, y + 102, IWd / 4 - 12, 12, trim(c.name, 10) + ' ' + short(c.balance), 7.6, T.muted, false, A.S);
    });
    const maxMo = Math.max(1, D.longest);
    dr.forEach((r, i) => {
      const ry = y + 122 + i * 46, hot = r.rate >= 12;
      P.rect(M + 12, ry, UW - 24, 42, T.card2, { round: true, border: T.line });
      P.text(M + 22, ry + 4, UW * 0.42, 15, trim(r.name, 26), 9.4, T.text, true, A.S);
      chip(M + 22, ry + 22, 78, 13, T.track, trim(r.category, 14), T.sky, 6.8);
      P.text(M + 106, ry + 21, 170, 14, 'EMI ' + money(r.emi) + ' · ' + r.rate + '% interest' + (hot ? ' 🔥' : ''), 7.8, hot ? T.amber : T.muted, false, A.S);
      P.text(M + UW - 142, ry + 4, 120, 16, money(r.balance), 11, T.exp, true, A.E);
      P.text(M + UW - 190, ry + 21, 168, 14, (r.noPayoff ? 'EMI below interest' : (r.estimated ? '≈ ' : '') + r.months + ' mo left') + ' · ' + Math.round(r.balance / D.total * 100) + '%', 8.2, r.noPayoff ? T.exp : T.text, true, A.E);
      P.rect(M + 22, ry + 37, UW - 44, 3, T.track, { round: true });
      if (!r.noPayoff) P.rect(M + 22, ry + 37, Math.max(4, (UW - 44) * r.months / maxMo), 3, hot ? T.amber : T.sky, { round: true });
    });
    if (dHidden > 0) P.text(M + 12, y + dH - 22, UW - 24, 12, '+ ' + dHidden + ' smaller loans included in the totals above', 7, T.muted, false, A.E);
    y += dH + G;
  }

  /* ---------- 4. category status ---------- */
  const MAX_CAT = 18, cats = m.categoryRows.slice(0, MAX_CAT), cCols = 3, cRows = Math.max(1, Math.ceil(cats.length / cCols)), cH = 44 + cRows * 58 + 22;
  const mp = ftMonthProgress_(m);
  panel(M, y, UW, cH, T.amber);
  head(M, y, UW, '🎯  CATEGORY SPEND STATUS · ' + ftFmtDate_(m.ranges.monthKey + '-01', 'MMM yyyy') + ' vs plan', T.text, '🟢 ok  🟠 ≥80%  🔴 over');
  if (!cats.length) P.text(M + 12, y + 44, UW - 24, 20, 'No category spending or budget data for this month.', 9, T.muted, false, A.S);
  const cw3 = (UW - 24 - 2 * 12) / 3;
  cats.forEach((c, i) => {
    const bx = M + 12 + (i % 3) * (cw3 + 12), by = y + 40 + Math.floor(i / 3) * 58, ic = categoryIcon_(c.category), pct = c.pct;
    const req = !c.positive && ftIsRequired_(m.categoryRows, c.category);
    const col = pct === null ? T.muted : req ? (pct > 105 ? T.amber : T.sky) : c.positive ? (pct >= 100 ? T.inc : T.amber) : pct > 100 ? T.exp : pct >= 80 ? T.amber : T.inc;
    P.text(bx, by, cw3, 14, ic[0] + ' ' + trim(c.category, req ? 12 : 15), 8.4, T.text, true, A.S);
    if (req) P.text(bx + cw3 - 56, by, 56, 14, 'REQUIRED', 6.4, T.dim, true, A.E);
    P.text(bx, by + 14, cw3 * 0.4, 14, pct === null ? 'no plan' : Math.round(pct) + '%', 9.4, col, true, A.S);
    P.text(bx + cw3 * 0.3, by + 14, cw3 * 0.7, 14, pct === null ? short(c.actual) : short(c.actual) + ' / ' + short(c.target), 8.2, T.muted, false, A.E);
    P.rect(bx, by + 31, cw3, 5, T.track, { round: true });
    if (pct !== null && pct > 0) P.rect(bx, by + 31, Math.max(5, cw3 * Math.min(1, pct / 100)), 5, col, { round: true });
    // "where you should be today" marker, then a one-line verdict: left / over, daily allowance and month-end pace
    if (pct !== null && mp.left > 0 && !req) P.rect(bx + cw3 * mp.frac - 0.6, by + 28, 1.4, 11, T.text);
    if (pct !== null) {
      const rem = c.target - c.actual, pace = mp.elapsed >= 5 && mp.left > 0 ? c.actual / mp.elapsed * mp.dim : null;
      let txt, tc = T.muted;
      if (req) { txt = rem > 0.5 ? 'Due ' + short(rem) : rem < -0.5 ? 'Paid · ' + short(-rem) + ' above plan' : 'Paid ✓'; tc = rem < -0.5 ? T.amber : rem > 0.5 ? T.muted : T.inc; }
      else if (c.positive) { txt = pct >= 100 ? 'Goal met ✓' : 'To go ' + short(rem); tc = pct >= 100 ? T.inc : T.muted; }
      else if (rem < 0) { txt = 'Over ' + short(-rem) + (pace !== null ? ' · pace ' + short(pace) : ''); tc = T.exp; }
      else { txt = 'Left ' + short(rem) + (mp.left > 0 ? ' · ' + short(rem / mp.left) + '/day' : ''); if (pace !== null && pace > c.target * 1.05) { txt += ' · pace ' + short(pace); tc = T.amber; } }
      P.text(bx, by + 38, cw3, 13, txt, 7.4, tc, false, A.S);
    }
  });
  {
    const sp = m.categoryRows.filter(c => !c.positive && c.target > 0 && !ftIsRequired_(m.categoryRows, c.category)), pt = sp.reduce((a2, c) => a2 + c.target, 0), pu = sp.reduce((a2, c) => a2 + c.actual, 0), over = sp.filter(c => c.actual > c.target).length;
    P.rect(M + 12, y + cH - 22, UW - 24, 0.6, T.line);
    P.text(M + 12, y + cH - 19, UW - 24, 14, sp.length ? 'Optional plan ' + short(pt) + ' · used ' + short(pu) + ' (' + Math.round(pt > 0 ? pu / pt * 100 : 0) + '%) · ' + over + ' of ' + sp.length + ' over · day ' + mp.elapsed + '/' + mp.dim + (mp.left > 0 ? '  |  marker = where you should be today' : '') : 'No monthly plan found for this month.', 7.4, T.muted, false, A.S);
  }
  y += cH + G;

  /* ---------- 5. deep dive ---------- */
  const dd = m.deepDive, ins = m.insights, IW = UW - 24, dw = (IW - 16) / 3;
  const maxSub = dd.length ? Math.max(1, ...dd.map(c => c.subs.length + (c.otherCount ? 1 : 0))) : 1;
  const cardH = 170 + maxSub * 31;
  const top3 = dd.reduce((s, c) => s + c.amount, 0);
  const ddH = 40 + 62 + cardH + 12 + 178 + 12;
  panel(M, y, UW, ddH, '#a78bfa');
  head(M, y, UW, '🔎  DEEP DIVE · OPTIONAL SPENDING', T.text, cur.expense > 0 ? 'Optional ' + short(ins.optExp) + ' (' + Math.round(ins.optExp / cur.expense * 100) + '%) · Required ' + short(ins.reqExp) : '');
  let dy = y + 40;
  // where every rupee went (stacked share bar)
  P.text(M + 12, dy, 380, 12, 'WHERE EVERY RUPEE WENT  (required in grey)', 7.4, T.muted, true, A.S);
  if (ins.shares.length) {
    let sx = M + 12;
    ins.shares.forEach((s, i) => {
      const w = Math.max(2, IW * s.pct / 100), col = s.required ? '#64748b' : FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)];
      P.rect(sx, dy + 14, w, 18, col);
      if (w >= 40) P.text(sx, dy + 14, w, 18, Math.round(s.pct) + '%', 8, '#0a0f1f', true, A.C);
      sx += w;
    });
    const lw = IW / 4;
    ins.shares.slice(0, 8).forEach((s, i) => {
      const lx = M + 12 + (i % 4) * lw, ly = dy + 36 + Math.floor(i / 4) * 13;
      P.ell(lx + 4, ly + 6, 3.5, s.required ? '#64748b' : FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)]);
      P.text(lx + 11, ly, lw - 12, 12, trim(s.name, 13) + ' ' + short(s.amount), 7.4, T.muted, false, A.S);
    });
  } else P.text(M + 12, dy + 16, IW, 16, 'No expense transactions in this period.', 9, T.muted, false, A.S);
  dy += 62;
  const pal = [T.sky, T.orange, T.net];
  if (!dd.length) P.text(M + 12, dy + 8, IW, 18, 'No optional spending in this period. Everything spent was a required commitment.', 8.6, T.muted, false, A.S);
  dd.forEach((c, i) => {
    const bx = M + 12 + i * (dw + 8), by = dy, col = pal[i], ic = categoryIcon_(c.name);
    P.rect(bx, by, dw, cardH, T.card2, { border: T.line }); P.rect(bx, by, dw, 3, col);
    P.text(bx + 10, by + 8, dw - 20, 16, ic[0] + ' ' + trim((i + 1) + '. ' + c.name, 20), 10, col, true, A.S);
    P.text(bx + 10, by + 26, dw * 0.55, 24, money(c.amount), 15, T.text, true, A.S);
    if (c.isNew) chip(bx + dw - 64, by + 30, 54, 15, T.track, 'NEW', T.amber, 7.6); else deltaChip(bx + dw - 64, by + 30, 54, c.deltaPct, true);
    // sparkline of this category across the chart buckets
    const sp = c.spark, spx = bx + 10, spw = dw - 20, spy = by + 56, sph = 22, vals = sp.filter(v => v !== null), smax = Math.max(1, ...vals);
    P.rect(spx, spy + sph, spw, 0.6, T.line);
    let last = null;
    sp.forEach((v, j) => {
      if (v === null) { last = null; return; }
      const px2 = spx + (sp.length === 1 ? spw / 2 : j * spw / (sp.length - 1)), py = spy + sph - (v / smax) * (sph - 3);
      if (last) P.line(last.x, last.y, px2, py, col, 1.4);
      last = { x: px2, y: py };
      if (j === sp.length - 1) P.ell(px2, py, 2.6, col, T.card2);
    });
    P.text(spx, spy + sph + 2, spw, 11, (Math.abs(c.optShare - c.share) < 1 ? Math.round(c.share) + '% of spend' : Math.round(c.optShare) + '% of optional · ' + Math.round(c.share) + '% of all'), 6.8, T.dim, false, A.S);
    P.rect(bx + 10, by + 104, dw - 20, 5, T.track, { round: true }); P.rect(bx + 10, by + 104, Math.max(5, (dw - 20) * Math.min(1, c.share / 100)), 5, col, { round: true });
    P.text(bx + 10, by + 112, dw - 20, 12, c.txns + ' txn' + (c.txns === 1 ? '' : 's') + ' · ' + short(c.perDay) + '/day', 7.6, T.text, true, A.S);
    if (c.largest) P.text(bx + 10, by + 124, dw - 20, 12, 'Top: ' + trim(c.largest.label, 11) + ' ' + short(c.largest.amount), 7.4, T.muted, false, A.S);
    P.text(bx + 10, by + 146, dw - 20, 12, 'TOP SUBCATEGORIES', 6.8, T.muted, true, A.S);
    if (!c.subs.length) P.text(bx + 10, by + 162, dw - 20, 16, 'No subcategory recorded.', 8, T.muted, false, A.S);
    c.subs.forEach((s, si) => {
      const sy = by + 162 + si * 31;
      P.text(bx + 10, sy, dw * 0.5, 13, (si + 1) + '. ' + trim(s.name, 15), 8.4, T.text, true, A.S);
      P.text(bx + dw * 0.4, sy, dw * 0.6 - 10, 13, money(s.amount) + '  ' + Math.round(s.share) + '%', 8.4, T.text, true, A.E);
      P.rect(bx + 10, sy + 15, dw - 20, 3, T.track); P.rect(bx + 10, sy + 15, Math.max(2, (dw - 20) * Math.min(1, s.share / 100)), 3, col);
      const sub2 = (s.isNew ? 'new this period' : s.deltaPct !== null ? ftArrow_(s.deltaPct) + ' vs prior' : '') + (s.note ? (s.isNew || s.deltaPct !== null ? ' · ' : '') + trim(s.note, 14) : '');
      P.text(bx + 10, sy + 18, dw - 20, 11, sub2 ? trim(sub2, 30) : '', 6.8, s.deltaPct !== null && s.deltaPct > 30 ? T.exp : T.dim, false, A.S);
    });
    if (c.otherCount) {
      const sy = by + 162 + c.subs.length * 31;
      P.text(bx + 10, sy, dw * 0.5, 13, '+ ' + c.otherCount + ' more', 8.2, T.muted, true, A.S);
      P.text(bx + dw * 0.4, sy, dw * 0.6 - 10, 13, money(c.otherAmount) + '  ' + Math.round(c.otherAmount / c.amount * 100) + '%', 8.2, T.muted, true, A.E);
    }
  });
  dy += cardH + 12;
  // rhythm + biggest transactions
  const hw = (IW - 8) / 2, bh = 178, rb = ins.rhythm.bars, rmax = Math.max(1, ...rb.map(b => b.value));
  P.rect(M + 12, dy, hw, bh, T.card2, { border: T.line }); P.rect(M + 12, dy, hw, 3, T.sky);
  P.text(M + 22, dy + 8, hw - 20, 14, '⏱️  ' + ins.rhythm.title, 9, T.text, true, A.S);
  const rx = M + 24, rw = hw - 24, rBase = dy + 108, rH = 56, rs = rw / rb.length, rbw = Math.min(26, rs - 8);
  P.rect(rx, rBase, rw, 0.6, T.dim);
  rb.forEach((b, i) => {
    const mid = rx + i * rs + rs / 2, h = b.value > 0 ? Math.max(3, Math.round(b.value / rmax * rH)) : 1;
    if (b.missing) P.text(rx + i * rs, rBase - 16, rs, 12, 'n/a', 7, T.dim, false, A.C);
    else { P.rect(mid - rbw / 2, rBase - h, rbw, h, b.hi ? T.exp : T.sky); if (b.value > 0) P.text(mid - 20, rBase - h - 13, 40, 12, short(b.value), 7, b.hi ? T.exp : T.muted, true, A.C); }
    P.text(rx + i * rs, rBase + 2, rs, 11, b.label, 7.2, T.muted, true, A.C);
    if (b.sub) P.text(rx + i * rs, rBase + 12, rs, 10, b.sub, 6.6, T.dim, false, A.C);
  });
  const stat = (sx, label, val, col) => { P.rect(sx, dy + 138, (hw - 28) / 3, 34, T.card, { round: true }); P.text(sx + 6, dy + 140, (hw - 28) / 3 - 12, 12, label, 6.6, T.muted, true, A.S); P.text(sx + 6, dy + 152, (hw - 28) / 3 - 12, 16, val, 9, col, true, A.S); };
  const sw3 = (hw - 28) / 3;
  stat(M + 18, 'AVG / DAY', money(ins.avgDay), T.text);
  stat(M + 18 + sw3 + 4, 'VS PRIOR', ins.avgDelta === null ? '—' : ftArrow_(ins.avgDelta), ins.avgDelta !== null && ins.avgDelta > 5 ? T.exp : ins.avgDelta !== null && ins.avgDelta < -5 ? T.inc : T.text);
  stat(M + 18 + (sw3 + 4) * 2, 'NO-SPEND', ins.noSpendDays + ' of ' + ins.observedDays, T.inc);
  const rx2 = M + 12 + hw + 8;
  P.rect(rx2, dy, hw, bh, T.card2, { border: T.line }); P.rect(rx2, dy, hw, 3, T.exp);
  P.text(rx2 + 10, dy + 8, hw - 20, 14, '💸  BIGGEST OPTIONAL SPENDS', 9, T.text, true, A.S);
  if (!ins.topTxns.length) P.text(rx2 + 10, dy + 36, hw - 20, 16, 'No optional spending in this period.', 8.6, T.muted, false, A.S);
  ins.topTxns.forEach((t, i) => {
    const ty = dy + 30 + i * 28;
    P.ell(rx2 + 18, ty + 11, 8, FT_PALETTE[i], T.card2); P.text(rx2 + 10, ty + 3, 16, 16, String(i + 1), 7.6, '#0a0f1f', true, A.C);
    P.text(rx2 + 32, ty, hw * 0.5, 13, trim(t.label, 24), 8.6, T.text, true, A.S);
    P.text(rx2 + 32, ty + 13, hw * 0.5, 11, trim(t.category, 16) + ' · ' + ftFmtDate_(t.date, 'd MMM'), 6.8, T.muted, false, A.S);
    P.text(rx2 + hw * 0.5, ty, hw * 0.5 - 12, 13, money(t.amount), 9, T.exp, true, A.E);
    P.text(rx2 + hw * 0.5, ty + 13, hw * 0.5 - 12, 11, Math.round(t.share) + '% of optional', 6.8, T.muted, false, A.E);
  });
  y += ddH + G;

  /* ---------- 6. where you are losing money + action plan ---------- */
  const lk = m.leaks, items = lk.items, lH = 84 + Math.max(1, items.length) * 62;
  P.rect(M, y, UW, lH, '#24101c', { border: '#7a2742' }); P.rect(M, y, UW, 3, T.exp);
  P.text(M + 12, y + 9, UW * 0.5, 18, '🕳️  WHERE YOU’RE LOSING MONEY', 10.5, T.exp, true, A.S);
  chip(M + UW - 236, y + 10, 114, 20, T.exp, 'Fix now ≈ ' + money(lk.recoverable), '#0a0f1f', 8);
  if (lk.trimSave > 0) chip(M + UW - 116, y + 10, 104, 20, T.amber, 'Trim ≈ ' + money(lk.trimSave), '#0a0f1f', 8);
  P.text(M + 12, y + 34, UW - 24, 28, items.length ? 'Acting on these keeps about ' + money(lk.totalSave) + (lk.shareOfSpend !== null && lk.shareOfSpend <= 100 ? ' (' + Math.round(lk.shareOfSpend) + '% of this window’s spend)' : '') + '. “Fix now” = fees, double charges and overshoots' + (lk.trimSave > 0 ? '; “Trim” = 30% of optional spend (eating out, subscriptions, avoidable categories).' : '.') : 'Nothing stands out as wasted in this window.', 7.6, T.muted, false, A.S, true);
  const lmax = Math.max(1, ...items.map(x => x.amount));
  if (!items.length) P.text(M + 12, y + 72, UW - 24, 20, '✅ No clear leaks found in this period’s records. Keep it up.', 9.4, T.inc, true, A.S);
  items.forEach((it, i) => {
    const ly = y + 72 + i * 62, col = it.kind === 'hard' ? T.exp : T.amber;
    P.rect(M + 12, ly, UW - 24, 58, '#2e1523', { round: true, border: '#4a2236' });
    P.ell(M + 30, ly + 16, 10, col); P.text(M + 20, ly + 8, 20, 16, String(i + 1), 9, '#0a0f1f', true, A.C);
    P.text(M + 48, ly + 4, UW - 170, 15, it.icon + ' ' + trim(it.title, 44), 9.4, T.text, true, A.S);
    P.text(M + 48, ly + 20, UW - 168, 14, trim(it.detail, 68), 8.2, T.muted, false, A.S);
    P.text(M + 48, ly + 36, UW - 168, 14, '→ ' + trim(it.action, 60), 8.2, it.kind === 'hard' ? '#fda4af' : '#fcd34d', true, A.S);
    P.text(M + UW - 118, ly + 4, 96, 16, money(it.amount), 11.5, col, true, A.E);
    P.rect(M + UW - 118, ly + 26, 96, 4, T.track, { round: true }); P.rect(M + UW - 118, ly + 26, Math.max(4, 96 * it.amount / lmax), 4, col, { round: true });
    chip(M + UW - 84, ly + 36, 62, 13, it.kind === 'hard' ? '#45192a' : '#3a2f10', it.kind === 'hard' ? 'FIX NOW' : 'TRIM', col, 6.2);
  });
  y += lH + G;

  const label = { daily: 'FOR TODAY & THE NEXT FEW DAYS', weekly: 'FOR NEXT WEEK', biweekly: 'FOR THE SECOND HALF OF THE MONTH', monthly: 'FOR NEXT MONTH' }[m.ranges.period];
  const take = m.takeaways, tH = 44 + Math.max(1, take.length) * 36;
  panel(M, y, UW, tH, T.inc, '#0f2a24');
  head(M, y, UW, '🧭  KEY TAKEAWAYS · ' + label, T.inc);
  if (!take.length) P.text(M + 12, y + 42, UW - 24, 20, 'Not enough recorded data to give advice for this period.', 9, T.muted, false, A.S);
  take.forEach((t, i) => {
    const ty = y + 38 + i * 36;
    P.ell(M + 24, ty + 15, 9, T.inc); P.text(M + 15, ty + 6, 18, 18, String(i + 1), 8.6, '#0a0f1f', true, A.C);
    P.text(M + 42, ty, UW - 56, 32, trim(t, 190), 9, T.text, false, A.S);
  });
  y += tH + 8;

  P.text(M, y, UW, 28, m.footer, 6.8, m.stale ? T.amber : T.dim, false, A.C, true);
  y += 28 + 8;
  return y;
}

const FT_TRANSFER_RE = /^(?:(?:internal|self|own|account|bank|wallet)[\s_-]*)?transfers?(?:[\s_-]*(?:in|out|to|from)\b.*)?$/i;
/* A transfer moves money between the user's own accounts. It is never income or spending. Mirrors the app's classifier. */
function isTransferLike_(r) {
  if (!r || typeof r !== 'object') return false;
  const kind = String(r.kind || r.type || r.transactionType || '').trim().toLowerCase();
  if (kind === 'transfer' || kind === 'internal transfer') return true;
  const to = String(r.toAccount || r.destinationAccount || '').trim();
  if (to && to !== String(r.account || '').trim()) return true;
  return FT_TRANSFER_RE.test(String(r.category || '').trim());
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
  // One spelling per category / subcategory across the whole snapshot ("Food" and "food " are the same bucket).
  const canonCat = {}, canonSub = {};
  const catOf_ = r => String(r && r.category || 'Uncategorised').trim().replace(/\s+/g, ' ') || 'Uncategorised';
  allRows.forEach(r => {
    if (!r || typeof r !== 'object') return;
    const c = catOf_(r), ck = c.toLowerCase(); if (!canonCat[ck]) canonCat[ck] = c;
    const sb = subcategoryOf_(r).replace(/\s+/g, ' '); if (sb) { const sk = ck + '|' + sb.toLowerCase(); if (!canonSub[sk]) canonSub[sk] = sb; }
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
  out.transfersExcluded = { count: 0, amount: 0 }; out.expenseRows = []; out.byDay = {};
  let counted = 0;
  rows.forEach(r => {
    const amount = Math.max(0, finiteAmount_(r.amount));
    if (isTransferLike_(r)) { out.transfersExcluded.count++; out.transfersExcluded.amount += amount; return; }
    const catRaw = catOf_(r), ckey = catRaw.toLowerCase(), cat = canonCat[ckey] || catRaw;
    const kind = String(r.kind || r.type || r.transactionType || '').trim().toLowerCase();
    if (kind === 'income') {
      counted++;
      out.income += amount;
      out.categoryIncome[cat] = (out.categoryIncome[cat] || 0) + amount;
    } else if (kind === 'expense') {
      counted++;
      out.expense += amount;
      out.categories[cat] = (out.categories[cat] || 0) + amount;
      const subRaw = subcategoryOf_(r).replace(/\s+/g, ' ');
      const sub = subRaw ? (canonSub[ckey + '|' + subRaw.toLowerCase()] || subRaw) : '(No subcategory recorded)';
      const key = ckey;
      if (!out.subcategories[key]) out.subcategories[key] = {};
      out.subcategories[key][sub] = (out.subcategories[key][sub] || 0) + amount;
      const comment = commentOf_(r), dk = recordDateKey_(r);
      out.expenseRows.push({ date: dk, amount: amount, category: cat, subcategory: subRaw ? sub : '', note: comment });
      out.byDay[dk] = (out.byDay[dk] || 0) + amount;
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
  out.count = counted;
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
  if (multi.schedules) recreateMultiTriggers_(multi.schedules, true);
  Logger.log('FINTRACK_IMAGE_DASHBOARD_V127_0 installed. Daily=' + !!daily.enabled + '; weekly=' + !!(multi.schedules && multi.schedules.weekly && multi.schedules.weekly.enabled) + '; biweekly=' + !!(multi.schedules && multi.schedules.biweekly && multi.schedules.biweekly.enabled) + '; monthly=' + !!(multi.schedules && multi.schedules.monthly && multi.schedules.monthly.enabled));
  return 'FinTrack v127 report triggers rebuilt from existing saved settings.';
}

// Keeps the existing daily trigger when nothing changed. Rebuilding it on every FinTrack publish makes Google
// pick a fresh random fire time inside the hour, which can push a day's email out or skip it.
const FT_BACKUP_DELAY_H = 2;   // must stay below FT_DUPLICATE_GUARD_MS (3h) so a healthy morning send blocks the backup
function ftWantedDailyTriggers_(time) { const h = Math.max(0, Math.min(23, Number(String(time).split(':')[0]))); return h + FT_BACKUP_DELAY_H <= 23 ? 2 : 1; }

function ensureDailyTrigger_(time) {
  const props = PropertiesService.getScriptProperties();
  const mine = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === FT_TRIGGER_HANDLER);
  if (mine.length === ftWantedDailyTriggers_(time) && props.getProperty(FT_PROP_TRIGGER_SIG + 'daily') === 'daily2|' + time) return false;
  recreateDailyTrigger_(time);
  return true;
}

function recreateDailyTrigger_(time) {
  deleteDailyTriggers_();
  PropertiesService.getScriptProperties().setProperty(FT_PROP_TRIGGER_SIG + 'daily', 'daily2|' + time);
  const parts = time.split(':').map(Number);
  const hour = Math.max(0, Math.min(23, parts[0]));
  const minute = Math.max(0, Math.min(59, parts[1]));
  const make = h => ScriptApp.newTrigger(FT_TRIGGER_HANDLER).timeBased().inTimezone('Asia/Kolkata').everyDays(1).atHour(h).nearMinute(minute).create();
  make(hour);
  // Safety net: if Google skips the morning run, the same handler runs again 2h later. The 3h duplicate guard turns it into a
  // no-op whenever the morning email already went out, so you never get two.
  if (ftWantedDailyTriggers_(time) === 2) make(hour + FT_BACKUP_DELAY_H);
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


/**
 * Run this from the Apps Script editor when a scheduled email does not arrive.
 * It prints the saved schedule, the installed triggers, the last trigger send and the snapshot age,
 * and rebuilds any missing trigger.
 */
function diagnoseFinTrackSchedule() {
  const props = PropertiesService.getScriptProperties();
  const cfg = JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}');
  const triggers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction() + ' [' + t.getEventType() + ']');
  Logger.log('Project time zone: ' + Session.getScriptTimeZone() + (Session.getScriptTimeZone() === 'Asia/Kolkata' ? '' : '  <-- MUST be Asia/Kolkata'));
  Logger.log('Daily config: enabled=' + !!cfg.enabled + ', time=' + (cfg.time || '-') + ', recipients=' + ((cfg.recipients || []).length));
  Logger.log('Installed triggers (' + triggers.length + '): ' + (triggers.join(' | ') || 'NONE'));
  ['daily', 'weekly', 'biweekly', 'monthly'].forEach(p => {
    const last = Number(props.getProperty(FT_PROP_LASTSENT_PREFIX + p)) || 0;
    Logger.log(p + ' last scheduled send: ' + (last ? Utilities.formatDate(new Date(last), FT_TZ, 'yyyy-MM-dd HH:mm') + ' IST' : 'never (by trigger)'));
    try {
      const lr = JSON.parse(props.getProperty(FT_PROP_LASTRUN_PREFIX + p) || 'null');
      Logger.log(p + ' last run: ' + (lr ? Utilities.formatDate(new Date(lr.at), FT_TZ, 'yyyy-MM-dd HH:mm') + ' IST (' + (lr.trigger ? 'trigger' : 'manual') + ') -> ' + lr.outcome : 'no record yet (recorded from the next run on)'));
    } catch (_) {}
  });
  try {
    const snap = JSON.parse(props.getProperty(FT_PROP_SNAPSHOT) || '{}');
    const age = snap.generatedAt ? (Date.now() - Date.parse(snap.generatedAt)) / 3600000 : null;
    Logger.log('Snapshot generated: ' + (snap.generatedAt || 'none') + (age === null ? '' : ' (' + age.toFixed(1) + ' h ago)'));
  } catch (err) { Logger.log('Snapshot unreadable: ' + err); }
  let fixed = '';
  if (cfg.enabled && (cfg.recipients || []).length) {
    const have = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === FT_TRIGGER_HANDLER).length;
    if (ensureDailyTrigger_(cfg.time || '08:00')) fixed = (have ? 'Daily triggers refreshed (morning run + 2h backup). ' : 'Daily trigger was MISSING and has been recreated. ');
  }
  Logger.log(fixed || 'No repair needed for the daily trigger.');
  return fixed || 'OK';
}
