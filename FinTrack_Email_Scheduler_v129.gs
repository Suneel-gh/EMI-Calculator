/**
 * FinTrack Financial Intelligence Email Scheduler
 * v129.0 — adds a cause-and-effect (fishbone) analysis to the weekly and monthly emails; everything else is unchanged from v128.
 * v128.0 — redesigned dashboard look (elevated light theme, gauge, flow, treemap, rings); one shared report pipeline for daily, weekly, biweekly and monthly emails.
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
    version:'128.0',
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
  model.rca = null;
  if (period === 'weekly' || period === 'monthly') { try { model.rca = buildRca_(model); } catch (e) { Logger.log('RCA skipped: ' + e); model.rca = null; } }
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
  // The dashboard is drawn in several equal-width slices so every slice is rendered at full resolution.
  // They are stacked with no gap, so the email reads as one continuous image.
  const keys = images.keys || [];
  const f = Math.min(1, Math.max(0.4, Number(images.contentFrac) || 1));
  const crop = f < 0.985;
  const imgStyle = crop
    ? 'display:block;border:0;height:auto;max-width:none;width:' + (100 / f).toFixed(2) + '%;margin-left:-' + (((1 / f) - 1) / 2 * 100).toFixed(2) + '%'
    : 'display:block;width:100%;height:auto;border:0;margin:0;padding:0;line-height:0;font-size:0';
  const img = keys.length ? '<div style="width:100%;overflow:hidden;border-radius:10px;line-height:0;font-size:0">' +
    keys.map(key => '<div style="width:100%;overflow:hidden;line-height:0;font-size:0"><img src="cid:' + key + '" alt="FinTrack financial dashboard" width="720" style="' + imgStyle + '"></div>').join('') + '</div>' : '';
  return '<!doctype html><html><body style="margin:0;padding:4px;background:#dfe4ef;font-family:Arial,Helvetica,sans-serif"><div style="max-width:720px;margin:0 auto">' + img +
    '<div style="font-size:12px;color:#566188;line-height:1.5;padding:8px 4px 0">' + html_(images.textSummary || '') + '</div></div></body></html>';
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
  let presId = '';
  try {
    // Slides renders a slide thumbnail at a fixed pixel width, so one very tall slide comes out blurry on a phone.
    // The dashboard is therefore drawn across several slides of a fresh 16:9 presentation, each rendered at full
    // resolution and stacked in the email. (Falls back to the template copy if a presentation cannot be created.)
    let pres;
    try { pres = SlidesApp.create('FinTrack temporary email dashboard'); presId = pres.getId(); }
    catch (err) {
      Logger.log('SlidesApp.create failed (' + err + '); using the template copy.');
      const templateId = String(typeof FT_DASHBOARD_TEMPLATE_ID !== 'undefined' ? FT_DASHBOARD_TEMPLATE_ID : '').trim();
      if (!templateId || templateId === 'INSERT_SLIDES_TEMPLATE_ID_HERE') throw new Error('Could not create a Slides presentation and FT_DASHBOARD_TEMPLATE_ID is not set.');
      presId = DriveApp.getFileById(templateId).makeCopy('FinTrack temporary email dashboard').getId();
      pres = SlidesApp.openById(presId);
    }
    const layout = drawDashboardSlices_(pres, model);
    const slideIds = layout.slideIds;
    pres.saveAndClose();

    const auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, inlineImages = {}, keys = [];
    slideIds.forEach((sid, i) => {
      const metaUrl = 'https://slides.googleapis.com/v1/presentations/' + encodeURIComponent(presId) + '/pages/' + encodeURIComponent(sid) + '/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE';
      const meta = UrlFetchApp.fetch(metaUrl, { headers: auth, muteHttpExceptions: true });
      if (meta.getResponseCode() < 200 || meta.getResponseCode() >= 300) throw new Error('Slides thumbnail API failed (' + meta.getResponseCode() + ') for part ' + (i + 1) + ': ' + meta.getContentText().slice(0, 300));
      const info = JSON.parse(meta.getContentText());
      if (!info.contentUrl) throw new Error('Slides thumbnail response did not include contentUrl.');
      // Only send the OAuth token to Google-owned hosts.
      const trusted = /^https:\/\/[a-z0-9.-]+\.(googleusercontent|googleapis|google)\.com\//i.test(info.contentUrl);
      const img = UrlFetchApp.fetch(info.contentUrl, { headers: trusted ? auth : {}, muteHttpExceptions: true });
      if (img.getResponseCode() < 200 || img.getResponseCode() >= 300) throw new Error('Dashboard PNG download failed (' + img.getResponseCode() + ') for part ' + (i + 1) + '.');
      const key = 'fintrackDashboard' + (i + 1);
      inlineImages[key] = img.getBlob().setName(key + '.png').setContentType('image/png');
      keys.push(key);
    });
    const s = model.current, m = model.money;
    return { inlineImages: inlineImages, keys: keys, contentFrac: layout.frac,
      textSummary: model.title + ' · ' + model.rangeLabel + '. Income ' + m(s.income) + ', expenses ' + m(s.expense) + ', net ' + m(s.net) + '.' };
  } finally {
    if (presId) { try { DriveApp.getFileById(presId).setTrashed(true); } catch (err) { Logger.log('Temporary dashboard cleanup warning: ' + err); } }
  }
}

/* ====================== dashboard renderer (Slides shapes -> PNG) ====================== */
/* ---------- root-cause (fishbone) analysis: weekly and monthly emails ---------- */
const FT_RCA_DISC_RE = /shopping|entertain|dining|food|apparel|styling|travel|gaming|subscription|misc|gift|luxury|party|movie|grooming|beauty|hobby/i;
const FT_RCA_SEV = ['#00a878', '#d98200', '#e07a1a', '#d6384f'];
function buildRca_(m) {
  const cur = m.current, prev = m.previousValid ? m.previous : null, period = m.ranges.period;
  const rows = (cur.expenseRows || []).filter(r => r && r.amount > 0);
  if (rows.length < 4 || !(cur.expense > 0)) return null;
  const days = Math.max(1, ftDaysBetween_(m.ranges.start, m.ranges.end).length);
  // Reference income for the window: the window's own income, else last month's income pro-rated to the window.
  let monthlyIncome = 0;
  try {
    const ms = ftMonthStart_(m.ranges.monthKey, -1);
    monthlyIncome = summarizePeriod_(m.snapshot, ms, ftMonthEnd_(ms), true).income || 0;
  } catch (e) { monthlyIncome = 0; }
  if (!(monthlyIncome > 0)) monthlyIncome = m.mtd && m.mtd.income > 0 ? m.mtd.income : 0;
  const ref = cur.income > 0 ? cur.income : (monthlyIncome > 0 ? monthlyIncome * Math.min(1, days / 30) : 0);
  const R = ref > 0 ? ref : Math.max(cur.expense, 1);
  const isFixed = r => ftIsRequired_(m.categoryRows, r.category) || /\b(emi|loan)\b/i.test(String(r.note || '') + ' ' + String(r.subcategory || ''));
  const sum = a => a.reduce((s, x) => s + (Number(x) || 0), 0);
  const grp = (list, keyFn) => { const o = {}; list.forEach(r => { const k = keyFn(r); o[k] = (o[k] || 0) + r.amount; }); return Object.keys(o).map(k => ({ k: k, v: o[k] })).sort((a, b) => b.v - a.v); };
  const sev = (v, a, b, c) => v >= c ? 3 : v >= b ? 2 : v >= a ? 1 : 0;
  const pctChange = (a, b) => b > 0 ? Math.round((a - b) / b * 100) : null;
  const target = ref > 0 ? ref * 0.8 : 0;
  const effect = ref <= 0 ? { tone: 2, head: 'NO INCOME', big: cur.expense, sub: 'spent' }
    : cur.expense > ref ? { tone: 3, head: 'OVERSPENT', big: cur.expense - ref, sub: 'beyond income' }
    : cur.expense > target ? { tone: 1, head: 'ABOVE TARGET', big: cur.expense - target, sub: 'over 80% target' }
    : { tone: 0, head: 'ON TRACK', big: ref - cur.expense, sub: 'kept' };
  const bones = [];
  const fixedRows = rows.filter(isFixed), varRows = rows.filter(r => !isFixed(r));
  // 1. EMIs & bills
  {
    const total = sum(fixedRows.map(r => r.amount)), share = total / R, causes = [];
    const emis = fixedRows.filter(r => /\b(emi|loan)\b/i.test(r.category + ' ' + (r.note || '') + ' ' + (r.subcategory || '')));
    grp(emis, r => r.note || r.subcategory || r.category).slice(0, 2).forEach(g => causes.push({ label: g.k, v: g.v }));
    grp(fixedRows.filter(r => emis.indexOf(r) < 0), r => r.category).slice(0, 2).forEach(g => causes.push({ label: g.k, v: g.v }));
    const debts = (m.snapshot.debtPosition || []).filter(d => d && Number(d.balance) > 0);
    const interest = sum(debts.map(d => Number(d.balance) * (Number(d.rate) || 0) / 1200)) * Math.min(1, days / 30);
    if (interest > 0) causes.push({ label: 'Loan interest', v: interest });
    const pf = prev ? sum((prev.expenseRows || []).filter(isFixed).map(r => r.amount)) : 0;
    const facts = ['Fixed commitments took ' + Math.round(share * 100) + '% of income (comfortable: under 35%).'];
    if (pf > 0 && Math.abs(total - pf) / pf > 0.1) facts.push('Fixed spend ' + (total > pf ? 'rose ' : 'fell ') + Math.abs(pctChange(total, pf)) + '% vs the prior period.');
    bones.push({ name: 'EMIs & bills', total: total, impact: Math.max(0, total - 0.35 * R), sev: sev(share, 0.2, 0.35, 0.5), causes: causes.slice(0, 3), facts: facts });
  }
  // 2. Lifestyle
  {
    const D = varRows.filter(r => FT_RCA_DISC_RE.test(r.category)), total = sum(D.map(r => r.amount)), share = total / R;
    const pD = prev ? sum((prev.expenseRows || []).filter(r => !isFixed(r) && FT_RCA_DISC_RE.test(r.category)).map(r => r.amount)) : 0;
    const causes = grp(D, r => r.category).slice(0, 3).map(g => ({ label: g.k, v: g.v }));
    const facts = ['Wants (shopping, dining, entertainment) were ' + Math.round(share * 100) + '% of income.'];
    if (pD > 0) facts.push('Wants ' + (total >= pD ? 'rose ' : 'fell ') + Math.abs(pctChange(total, pD)) + '% vs the prior period.');
    bones.push({ name: 'Lifestyle', total: total, impact: Math.max(total > pD && pD > 0 ? total - pD : 0, total - 0.15 * R, 0), sev: sev(share, 0.1, 0.2, 0.3), causes: causes, facts: facts });
  }
  // 3. Budget gaps (month to date against the plan)
  {
    const over = (m.categoryRows || []).filter(r => r.hasBudget && !r.positive && r.target > 0 && r.actual > r.target * 1.02);
    const planned = {}; (m.categoryRows || []).forEach(r => { if (r.hasBudget) planned[r.category.toLowerCase()] = 1; });
    const unb = grp(varRows.filter(r => !planned[String(r.category).toLowerCase()]), r => r.category);
    const overT = sum(over.map(r => r.actual - r.target)), unbT = sum(unb.map(g => g.v));
    const causes = over.sort((a, b) => (b.actual - b.target) - (a.actual - a.target)).slice(0, 2).map(r => ({ label: r.category + ' over plan', v: r.actual - r.target }));
    if (unbT > 0) causes.push({ label: 'No limit set', v: unbT });
    const hasPlan = (m.categoryRows || []).some(r => r.hasBudget);
    const facts = [hasPlan ? over.length + ' categor' + (over.length === 1 ? 'y is' : 'ies are') + ' over plan this month (' + money_(m, overT) + ' beyond limits).' : 'No monthly plan is set, so nothing limits spending.'];
    if (unbT > 0) facts.push(money_(m, unbT) + ' went to categories with no limit.');
    bones.push({ name: 'Budget gaps', total: overT + unbT, impact: overT + unbT * 0.5, sev: !hasPlan ? 2 : sev((overT + unbT * 0.5) / Math.max(R * 0.3, 1), 0.05, 0.15, 0.3), causes: causes.slice(0, 3), facts: facts });
  }
  // 4. Behaviour
  {
    const byDay = {}; varRows.forEach(r => { byDay[r.date] = (byDay[r.date] || 0) + r.amount; });
    const dv = Object.keys(byDay).map(d => ({ d: d, v: byDay[d] })), vt = sum(dv.map(x => x.v)), avg = dv.length ? vt / dv.length : 0;
    const thr = Math.max(avg * 3, ref > 0 ? ref * 0.05 : 0), spikes = dv.filter(x => x.v > thr).sort((a, b) => b.v - a.v);
    const causes = spikes.slice(0, 2).map(x => ({ label: 'Spike ' + ftFmtDate_(x.d, 'd MMM'), v: x.v }));
    const big = varRows.slice().sort((a, b) => b.amount - a.amount).slice(0, 3), bigT = sum(big.map(r => r.amount));
    if (vt > 0 && bigT / vt > 0.3 && varRows.length >= 6) causes.push({ label: 'Top 3 purchases', v: bigT });
    const facts = [];
    if (spikes.length) facts.push(spikes.length + ' heavy day' + (spikes.length > 1 ? 's' : '') + ' made up ' + Math.round(sum(spikes.map(x => x.v)) / Math.max(vt, 1) * 100) + '% of everyday spend.');
    if (!facts.length) facts.push('No unusual spikes. Everyday spending was steady.');
    bones.push({ name: 'Behaviour', total: sum(spikes.map(x => x.v)), impact: sum(spikes.map(x => Math.max(0, x.v - avg * 2))), sev: sev(sum(spikes.map(x => Math.max(0, x.v - avg * 2))) / R, 0.03, 0.08, 0.15), causes: causes.slice(0, 3), facts: facts });
  }
  // 5. Small leaks
  {
    const th = Math.max(200, (monthlyIncome > 0 ? monthlyIncome : R) * 0.004), S = varRows.filter(r => r.amount < th), st = sum(S.map(r => r.amount));
    const causes = grp(S, r => r.category).slice(0, 3).map(g => ({ label: g.k, v: g.v }));
    const facts = [S.length ? S.length + ' small purchases (under ' + money_(m, th) + ') added up to ' + money_(m, st) + ', ' + Math.round(st / Math.max(cur.expense, 1) * 100) + '% of spending.' : 'No meaningful small-spend leak.'];
    bones.push({ name: 'Small leaks', total: st, impact: st * 0.5, sev: sev(st / Math.max(cur.expense, 1), 0.04, 0.1, 0.18), causes: causes, facts: facts });
  }
  // 6. Income
  {
    const causes = [], facts = []; let impact = 0, s = 0;
    if (!(cur.income > 0) && !(monthlyIncome > 0)) { s = 2; facts.push('No income was recorded, so spending cannot be compared to earnings.'); causes.push({ label: 'No income logged', v: cur.expense }); }
    else {
      if (period === 'monthly' && prev && prev.income > 0 && cur.income < prev.income * 0.9) { const d = prev.income - cur.income; impact += d; s = Math.max(s, sev(d / prev.income, 0.1, 0.2, 0.35)); causes.push({ label: 'Income fell', v: d }); facts.push('Income was ' + money_(m, d) + ' lower than the prior period.'); }
      if (ref > 0 && cur.expense > ref) { impact += cur.expense - ref; s = Math.max(s, 2); causes.push({ label: 'Spend above income', v: cur.expense - ref }); facts.push('Spending exceeded income by ' + money_(m, cur.expense - ref) + '.'); }
      if (!facts.length) facts.push(cur.income > 0 ? 'Income covered spending.' : 'No salary landed in this window; compared against last month\'s income pro-rated.');
    }
    bones.push({ name: 'Income', total: cur.income, impact: impact, sev: s, causes: causes, facts: facts });
  }
  bones.forEach(b => { b.total = Math.round(b.total); b.impact = Math.round(b.impact); b.causes.forEach(c => { c.v = Math.round(c.v); }); });
  const tI = sum(bones.map(b => b.impact));
  const ranked = bones.filter(b => b.impact > 0).slice().sort((a, b) => b.impact - a.impact).map(b => ({ name: b.name, impact: b.impact, share: tI ? b.impact / tI : 0 }));
  const worst = ranked[0] ? bones.find(b => b.name === ranked[0].name) : null;
  return { effect: effect, bones: bones, ranked: ranked, worst: worst, ref: ref, scope: period === 'weekly' ? 'this week' : 'this month' };
}
function money_(m, v) { return m.money(v); }

/* v128 visual redesign: elevated light-gray theme, gauge hero, flow, treemap, line chart, budget rings, donut deep dive.
   Only this renderer changed. The report model, math, snapshot handling, scheduling and the app are untouched. */
const FT_THEME = { bg: '#dfe4ef', card: '#f8f9fd', card2: '#ecf0f8', line: '#d2d9ea', shadow: '#c3cce0', text: '#141a3d', muted: '#566188', dim: '#7e89ad', track: '#d6ddee',
  inc: '#00a878', exp: '#e5324f', net: '#6a4df0', amber: '#d98200', sky: '#0a90d6', orange: '#e07a1a', pink: '#d6389f',
  tg: '#d6f3e8', tb: '#fde1e7', ta: '#fdebcb', tn: '#e2e7f4', ink: '#ffffff' };
const FT_PALETTE = ['#0a90d6', '#e07a1a', '#6a4df0', '#00a878', '#d6389f', '#d98200', '#64748b'];
const FT_TILE_COLORS = ['#00a878', '#0a90d6', '#6a4df0', '#d6389f', '#e07a1a', '#0f9d9a', '#64748b', '#8590b3'];
const FT_FONT = 'Roboto';

function ftMix_(a, b, t) {
  const pa = [1, 3, 5].map(i => parseInt(a.substr(i, 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.substr(i, 2), 16));
  return '#' + pa.map((v, i) => ('0' + Math.round(v + (pb[i] - v) * t).toString(16)).slice(-2)).join('');
}

/* Drawing target that writes real Slides shapes, scaled uniformly (k) into the template page. */
function ftSlidesTarget_(slide, k, offX, offY, pageH) {
  offY = offY || 0;
  const SA = SlidesApp, X = v => offX + v * k, Y = v => offY + v * k, S = v => v * k;
  // Shapes entirely outside this slice are skipped (they belong to another slice); straddling shapes are clipped by the page edge.
  const out = (y, h) => pageH ? (Y(y) + S(h) < -1 || Y(y) > pageH + 1) : false;
  const style = (sh, fill, border, bw) => {
    if (fill) sh.getFill().setSolidFill(fill); else sh.getFill().setTransparent();
    if (border) { sh.getBorder().getLineFill().setSolidFill(border); sh.getBorder().setWeight(Math.max(0.25, (bw || 0.75) * (bw > 2 ? k : 1))); } else sh.getBorder().setTransparent();
  };
  return {
    rect(x, y, w, h, fill, o) {
      o = o || {};
      // Slides rounds corners at ~17% of the short side, so only small shapes are rounded.
      if (out(y, h)) return null;
      const round = o.round && Math.min(w, h) <= 48;
      const sh = slide.insertShape(round ? SA.ShapeType.ROUND_RECTANGLE : SA.ShapeType.RECTANGLE, X(x), Y(y), S(w), Math.max(0.5, S(h)));
      style(sh, fill, o.border, o.bw); return sh;
    },
    ell(cx, cy, r, fill, border) { if (out(cy - r, r * 2)) return null; const sh = slide.insertShape(SA.ShapeType.ELLIPSE, X(cx - r), Y(cy - r), S(r * 2), S(r * 2)); style(sh, fill, border, 0.75); return sh; },
    ring(cx, cy, r, color, weight) { if (out(cy - r, r * 2)) return null; const sh = slide.insertShape(SA.ShapeType.ELLIPSE, X(cx - r), Y(cy - r), S(r * 2), S(r * 2)); style(sh, null, color, weight); return sh; },
    line(x1, y1, x2, y2, color, w) { if (out(Math.min(y1, y2) - 2, Math.abs(y2 - y1) + 4)) return null; const l = slide.insertLine(SA.LineCategory.STRAIGHT, X(x1), Y(y1), X(x2), Y(y2)); l.getLineFill().setSolidFill(color); l.setWeight(Math.max(0.5, (w || 1.5) * k)); return l; },
    text(x, y, w, h, str, size, color, bold, align, top) {
      if (out(y - 3.6, h + 7.2)) return null;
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
function ftNullTarget_() { const n = () => null; return { rect: n, ell: n, ring: n, line: n, text: n }; }

const FT_W = 480;
function measureDashboard_(m) { return Math.ceil(paintDashboard_(ftNullTarget_(), m)); }

/* Draw the dashboard across n equal slides (slice i shows layout rows i*pageH/k .. (i+1)*pageH/k). */
function drawDashboardSlices_(pres, m) {
  const natural = measureDashboard_(m), pageW = pres.getPageWidth(), pageH = pres.getPageHeight();
  const k0 = pageW / FT_W;
  // n whole slides; k is chosen so the content fills them exactly (k <= k0, so it never overflows the width).
  const n = Math.max(1, Math.floor(natural * k0 / pageH + 1e-6)), k = Math.min(k0, n * pageH / natural);
  const offX = (pageW - FT_W * k) / 2, frac = Math.min(1, FT_W * k / pageW);
  Logger.log('Dashboard layout: page ' + Math.round(pageW) + 'x' + Math.round(pageH) + ' pt; content ' + FT_W + 'x' + natural + ' units; scale ' + k.toFixed(3) + '; ' + n + ' slice(s).');
  const slides = [pres.getSlides()[0]];
  for (let i = 1; i < n; i++) slides.push(pres.appendSlide(SlidesApp.PredefinedLayout.BLANK));
  slides.forEach((sl, i) => {
    sl.getPageElements().forEach(e => e.remove());
    sl.getBackground().setSolidFill(FT_THEME.bg);
    paintDashboard_(ftSlidesTarget_(sl, k, offX, -i * pageH, pageH), m);
  });
  return { natural: natural, k: k, frac: 1, slideIds: slides.map(sl => sl.getObjectId()) };
}

function paintDashboard_(P, m) {
  const T = FT_THEME, W = FT_W, M = 14, G = 12, UW = W - M * 2, A = { S: 'START', E: 'END', C: 'CENTER' };
  const money = m.money, cur = m.current, prev = m.previousValid ? m.previous : null, period = m.ranges.period, isMonthly = period === 'monthly';
  const trim = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const short = v => { const n = Math.abs(Number(v) || 0); return n >= 1e7 ? (n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? (n / 1e5).toFixed(1) + 'L' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(Math.round(n)); };
  const sgn = v => (Math.abs(v) < 0.5 ? '' : v > 0 ? '+' : '−') + short(v);
  const nice = v => { v = Number(v) || 0; return (v < 0 ? '−' : '') + short(v); };
  const chip = (x, y, w, h, fill, label, color, size) => { P.rect(x, y, w, h, fill, { round: true }); P.text(x, y, w, h, label, size || 8.8, color, true, A.C); };
  const panel = (x, y, w, h) => { P.rect(x + 1, y + 3, w, h, T.shadow); P.rect(x, y, w, h, T.card, { border: '#ffffff', bw: 1 }); };
  const head = (y, title, right) => {
    P.text(M + 14, y + 10, UW * 0.62, 16, title, 11, T.text, true, A.S);
    if (right) P.text(M + UW * 0.45, y + 11, UW * 0.55 - 14, 14, right, 8.8, T.muted, false, A.E);
  };
  const dots = (cx, cy, r, a0, a1, th, color, sp) => {
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * r / (th * (sp || 0.8))));
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; P.ell(cx + r * Math.cos(a), cy + r * Math.sin(a), th / 2, color); }
  };
  const deltaPill = (x, y, w, pct, upIsBad, suffix) => {
    if (pct === null || pct === undefined) return;
    const bad = upIsBad ? pct > 5 : pct < -5, good = upIsBad ? pct < -5 : pct > 5;
    chip(x, y, w, 15, bad ? T.tb : good ? T.tg : T.tn, ftArrow_(pct) + (suffix || ''), bad ? T.exp : good ? T.inc : T.muted, 8.8);
  };
  const currencyShort = v => { const t = String(money(0)).replace(/[0-9\s-]/g, ''); return (v < 0 ? '-' : '') + t + short(v); };
  const has = cur.count > 0, mt = m.mtd;
  const ratio = cur.income > 0 ? cur.expense / cur.income : null;
  let y = 0;

  /* ---------- top bar ---------- */
  P.rect(0, 0, W, 6, T.net);
  P.text(M + 2, 14, 270, 18, 'FINTRACK · ' + String(m.title || '').toUpperCase(), 9, T.muted, true, A.S);
  chip(W - M - 196, 14, 196, 20, '#ffffff', m.rangeLabel, T.text, 9);
  y = 44;

  /* ---------- 1. hero: gauge + income / spent / month ---------- */
  {
    const H = 372, cx = W / 2, cy = y + 134, r = 98, th = 13;
    panel(M, y, UW, H);
    const maxes = [2, 4, 8, 12, 20, 40], GM = ratio === null ? 4 : (maxes.find(v => v >= ratio * 1.05) || 40);
    const f = v => Math.PI + Math.PI * Math.min(Math.max(v, 0), GM) / GM;
    [[0, 1, '#bfe9da'], [1, 2, '#f4d9a4'], [2, GM, T.exp]].forEach(z => { if (z[0] < GM) dots(cx, cy, r, f(z[0]) + 0.012, f(Math.min(z[1], GM)) - 0.012, th, z[2]); });
    for (let i = 0; i <= 4; i++) {
      const v = GM * i / 4, a = f(v);
      P.text(cx + (r + 22) * Math.cos(a) - 18, cy + (r + 22) * Math.sin(a) - 7, 36, 14, (Math.round(v * 10) / 10) + '×', 8.8, T.dim, false, A.C);
    }
    const needleV = ratio === null ? (cur.expense > 0 ? GM : 0) : ratio, na = f(needleV);
    P.line(cx, cy, cx + (r - 26) * Math.cos(na), cy + (r - 26) * Math.sin(na), T.text, 3);
    P.ell(cx, cy, 7, T.text);
    const tone = ratio === null ? (cur.expense > 0 ? T.exp : T.muted) : ratio > 1 ? T.exp : ratio > 0.8 ? T.amber : T.inc;
    let kicker, big;
    if (!has) { kicker = 'This window'; big = 'No transactions'; }
    else if (ratio === null) { kicker = 'Income this window'; big = cur.expense > 0 ? 'None recorded' : 'No activity'; }
    else if (ratio >= 1) { kicker = 'You spent'; big = ratio.toFixed(1) + '× income'; }
    else { kicker = 'You spent'; big = Math.round(ratio * 100) + '% of income'; }
    P.text(M, cy + 14, UW, 14, kicker, 10, T.muted, true, A.C);
    P.text(M, cy + 28, UW, 36, big, 27, tone, true, A.C);
    if (has) {
      P.text(cx - 130, cy + 64, 126, 18, 'Net this ' + ({ daily: 'window', weekly: 'week', biweekly: 'fortnight', monthly: 'month' }[period] || 'period'), 10.5, T.muted, true, A.E);
      P.text(cx + 4, cy + 63, 130, 20, (cur.net < 0 ? '−' : cur.net > 0 ? '+' : '') + money(Math.abs(cur.net)), 13, cur.net < 0 ? T.exp : T.inc, true, A.S);
    }
    // three tiles
    const ty = cy + 92, tw = (UW - 28 - 16) / 3, th2 = 66;
    const pr = cur.income > 0 ? cur.net / cur.income * 100 : null;
    const dInc = prev ? ftPct_(cur.income, prev.income) : null, dExp = prev ? ftPct_(cur.expense, prev.expense) : null;
    const tiles = [
      ['INCOME', has ? money(cur.income) : '—', T.inc, dInc, false],
      ['SPENT', has ? money(cur.expense) : '—', T.exp, dExp, true],
      isMonthly ? ['SAVED', pr === null ? '—' : Math.round(pr) + '%', pr === null ? T.muted : pr >= 0 ? T.inc : T.exp, null, false] : ['MONTH SO FAR', sgn(mt.net), mt.net >= 0 ? T.inc : T.exp, null, false]
    ];
    tiles.forEach((t, i) => {
      const kx = M + 14 + i * (tw + 8);
      P.rect(kx, ty, tw, th2, T.card2, { round: true });
      P.text(kx + 10, ty + 7, tw - 14, 12, t[0], 8.8, T.muted, true, A.S);
      P.text(kx + 10, ty + 20, tw - 14, 22, t[1], 14, t[2], true, A.S);
      if (t[3] !== null && t[3] !== undefined) deltaPill(kx + 10, ty + 46, tw - 18, t[3], t[4], '');
      else if (i === 2 && !isMonthly) P.text(kx + 10, ty + 44, tw - 14, 14, short(mt.income) + ' in · ' + short(mt.expense) + ' out', 8.8, T.muted, false, A.S);
      else if (i === 2 && isMonthly) P.text(kx + 10, ty + 44, tw - 14, 14, cur.net >= 0 ? 'of income kept' : 'overspent', 8.8, T.muted, false, A.S);
    });
    if (prev && has) P.text(M + 14, ty + th2 + 2, UW - 28, 12, 'Arrows compare with ' + m.ranges.comparisonLabel, 8.8, T.dim, false, A.S);
    // month plan strip
    const mp = ftMonthProgress_(m), sp = m.categoryRows.filter(c => !c.positive && c.target > 0 && !ftIsRequired_(m.categoryRows, c.category));
    const pt = sp.reduce((a2, c) => a2 + c.target, 0), pu = sp.reduce((a2, c) => a2 + c.actual, 0), over = sp.filter(c => c.actual > c.target).length, sy = ty + th2 + 18;
    if (sp.length && pt > 0) {
      const upct = pu / pt * 100;
      P.text(M + 14, sy, UW - 130, 14, 'Month plan · ' + short(pu) + ' of ' + short(pt) + ' optional budget', 9, T.text, true, A.S);
      P.text(M + UW - 140, sy, 126, 14, Math.round(upct) + '% · day ' + mp.elapsed + '/' + mp.dim, 9, upct > 100 ? T.exp : upct > 80 ? T.amber : T.inc, true, A.E);
      P.rect(M + 14, sy + 18, UW - 28, 8, T.track, { round: true });
      P.rect(M + 14, sy + 18, Math.max(6, (UW - 28) * Math.min(1, upct / 100)), 8, upct > 100 ? T.exp : upct > 80 ? T.amber : T.inc, { round: true });
      if (mp.left > 0) P.rect(M + 14 + (UW - 28) * mp.frac - 1, sy + 14, 2, 16, T.text);
      P.text(M + 14, sy + 30, UW - 28, 13, (mp.left > 0 ? 'marker = where you should be today · ' : '') + over + ' of ' + sp.length + ' categories over plan', 8.8, T.dim, false, A.S);
    } else P.text(M + 14, sy, UW - 28, 14, 'No monthly plan found for this month.', 9, T.muted, false, A.S);
    y += H + G;
  }

  /* ---------- 2. attention strips ---------- */
  {
    const al = m.alert, lvl = /ACTION/.test(al.badge) ? 2 : /WATCH/.test(al.badge) ? 1 : 0;
    const tint = [T.tg, T.ta, T.tb][lvl], acc = [T.inc, T.amber, T.exp][lvl], edge = [ '#a8e0cb', '#f0cf94', '#f4b6c1'][lvl];
    P.text(M + 4, y, UW * 0.6, 16, ['On track', 'Watch closely', 'Needs your attention'][lvl], 11, T.text, true, A.S);
    y += 22;
    al.lines.forEach((ln) => {
      const rh = 38;
      P.rect(M, y, UW, rh, tint, { border: edge });
      P.rect(M, y, 4, rh, acc);
      chip(M + 12, y + 11, 86, 16, acc, ln.tag, '#ffffff', 8.8);
      P.text(M + 106, y + 2, UW - 118, rh - 4, trim(ln.text, 118), 9, T.text, false, A.S);
      y += rh + 6;
    });
    y += G - 6;
  }

  /* ---------- 3. where the money went (flow) ---------- */
  const ins = m.insights;
  if (has && cur.expense > 0 && ins.shares.length) {
    const H = 226;
    panel(M, y, UW, H);
    head(y, 'Where the money went', money(cur.expense) + ' spent');
    const top0 = y + 42, BH = 140, sc = BH / Math.max(1, Math.max(cur.income, cur.expense)), bx = M + 16, bw = 14;
    const incH = Math.max(0, cur.income * sc), gapH = Math.max(0, (cur.expense - cur.income) * sc), expH = cur.expense * sc;
    if (incH > 0) P.rect(bx, top0, bw, Math.max(3, incH), T.inc, { round: true });
    if (gapH > 0) P.rect(bx, top0 + incH + (incH > 0 ? 3 : 0), bw, Math.max(3, gapH), T.exp, { round: true });
    const lab = (yy, t1, t2, col) => { P.text(bx + bw + 6, yy, 96, 13, t1, 9, col, true, A.S); P.text(bx + bw + 6, yy + 12, 96, 12, t2, 8.8, T.muted, false, A.S); };
    if (incH > 0) lab(top0 + Math.max(0, incH / 2 - 12), 'Income', short(cur.income), T.inc);
    if (gapH > 0) lab(top0 + incH + gapH / 2 - 8, cur.income > 0 ? 'Gap' : 'No income', short(cur.expense - cur.income) + ' beyond income', T.exp);
    const mx = bx + 138;
    // middle "spent" bar made of the category segments
    let sy2 = top0;
    const segs = ins.shares.slice(0, 5).map((s2, i) => ({ s: s2, col: s2.required ? '#8590b3' : FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)] }));
    const kept = cur.income - cur.expense;
    if (kept > 0.5) segs.push({ s: { name: 'Kept (not spent)', amount: kept, pct: cur.income > 0 ? kept / cur.income * 100 : 0 }, col: T.inc });
    const rx = M + UW - 190, itemH = Math.min(28, (BH + 14) / segs.length);
    segs.forEach((g, i) => {
      const h = Math.max(3, g.s.amount * sc), cy2 = sy2 + h / 2, iy = top0 + i * itemH + itemH / 2 - 4;
      P.rect(mx, sy2, 14, h, g.col);
      P.line(mx + 14, cy2, rx - 6, iy + 4, g.col, 1.4);
      P.rect(rx, iy - 5, 6, 18, g.col, { round: true });
      P.text(rx + 12, iy - 6, 178, 13, trim(g.s.name, 16), 9, T.text, true, A.S);
      P.text(rx + 12, iy + 6, 178, 12, money(g.s.amount) + ' · ' + Math.round(g.s.pct) + '%', 8.8, T.muted, false, A.S);
      sy2 += h;
    });
    P.text(mx - 24, top0 + Math.max(expH + (cur.income > cur.expense ? (cur.income - cur.expense) * sc : 0), 10) + 6, 110, 13, cur.income > cur.expense ? 'Income ' + short(cur.income) : 'Spent ' + short(cur.expense), 9, T.text, true, A.S);
    y += H + G;
  }

  /* ---------- 4. accounts (treemap) ---------- */
  {
    const accounts = m.accounts, total = accounts.reduce((s, a) => s + a.balance, 0);
    const pos = accounts.filter(a => a.balance > 0).slice(0, 8), neg = accounts.filter(a => a.balance < 0), hidden = accounts.filter(a => a.balance > 0).length - pos.length;
    const TH = 124, H = 44 + TH + 12 + (neg.length ? 16 : 0) + (hidden > 0 ? 14 : 0);
    panel(M, y, UW, H);
    head(y, 'Account balances (' + accounts.length + ')');
    chip(M + UW - 190, y + 8, 176, 22, total < 0 ? T.tb : T.tg, 'Consolidated  ' + money(total), total < 0 ? T.exp : T.inc, 10);
    if (!pos.length) P.text(M + 14, y + 50, UW - 28, 18, accounts.length ? 'No account has a positive balance.' : 'No account balances in the snapshot.', 9, T.muted, false, A.S);
    else {
      const groups = [pos.slice(0, 2), pos.slice(2, 5), pos.slice(5, 8)].filter(g => g.length), gs = groups.map(g => g.reduce((s, a) => s + a.balance, 0)), gt = gs.reduce((a, b) => a + b, 0);
      let gx = M + 14; const TW = UW - 28;
      groups.forEach((g, gi) => {
        const wts = gs.map(v => Math.max(v / gt, 0.2)), wsum = wts.reduce((a, b) => a + b, 0), gwAdj = gi === groups.length - 1 ? M + 14 + TW - gx : TW * wts[gi] / wsum;
        const raw = g.map(a => Math.max(a.balance / gs[gi] * TH, 30)), kk = TH / raw.reduce((a, b) => a + b, 0);
        let ay = y + 40;
        g.forEach((a, ai) => {
          const h = raw[ai] * kk, col = FT_TILE_COLORS[pos.indexOf(a) % FT_TILE_COLORS.length];
          P.rect(gx, ay + 1.5, gwAdj - 3, h - 3, col, { round: true });
          const narrow = gwAdj < 110;
          if (h >= 44) { P.text(gx + 8, ay + 5, gwAdj - 18, 13, narrow ? trim(String(a.name).split(' ')[0], 9) : trim(a.name, 16), 9, '#ffffff', true, A.S); P.text(gx + 8, ay + 19, gwAdj - 18, 20, narrow ? currencyShort(a.balance) : money(a.balance), narrow ? 11 : 12.5, '#ffffff', true, A.S); }
          else P.text(gx + 8, ay + 1.5, gwAdj - 18, h - 3, narrow ? trim(String(a.name).split(' ')[0], 8) + ' ' + short(a.balance) : trim(a.name, 10) + '  ' + money(a.balance), 9, '#ffffff', true, A.S);
          ay += h;
        });
        gx += gwAdj;
      });
    }
    let ny = y + 40 + TH + 8;
    if (neg.length) { P.text(M + 14, ny, UW - 28, 14, 'Overdrawn: ' + neg.slice(0, 3).map(a => trim(a.name, 14) + ' ' + money(a.balance)).join(' · '), 9, T.exp, true, A.S); ny += 16; }
    if (hidden > 0) P.text(M + 14, ny, UW - 28, 12, '+ ' + hidden + ' smaller account' + (hidden > 1 ? 's' : '') + ' included in the consolidated balance', 8.8, T.muted, false, A.E);
    y += H + G;
  }

  /* ---------- 5. cash flow (lines) ---------- */
  {
    const tr = m.trend, live = tr.filter(r => !r.missing), H = 218, unit = { daily: 'day', weekly: 'week', biweekly: 'period', monthly: 'month' }[period] || 'period';
    panel(M, y, UW, H);
    const spendVals = live.map(r => r.expense), peakV = Math.max(0, ...spendVals), peakB = live.find(r => r.expense === peakV && peakV > 0);
    const avgV = live.length ? spendVals.reduce((a2, b2) => a2 + b2, 0) / live.length : 0, hasAvg = live.length >= 3 && avgV > 0;
    head(y, (period === 'daily' ? 'Daily' : period === 'weekly' ? 'Weekly' : period === 'biweekly' ? 'Fortnight' : 'Monthly') + ' cash flow', live.length ? 'avg spend ' + short(avgV) + ' per ' + unit : 'No history yet');
    const px = M + 40, pw = UW - 40 - 18, topY = y + 46, baseY = y + 46 + 104, plotH = baseY - topY;
    const rawMax = Math.max(1, ...live.map(r => Math.max(r.income, r.expense))) * 1.04, pow = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const maxV = pow * ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(st => st * pow >= rawMax) || 10);
    const n = tr.length, slot = pw / n, xs = i => px + slot * i + slot / 2, yv = v => baseY - Math.max(0, v) / maxV * plotH;
    // shade the buckets that make up the reported window (daily view shows context days around it)
    if (period === 'daily') {
      const inWin = tr.map((r, i) => (r.start >= m.ranges.start && r.end <= m.ranges.end) ? i : -1).filter(i => i >= 0);
      if (inWin.length && inWin.length < n) { P.rect(px + slot * inWin[0], topY - 12, slot * inWin.length, plotH + 12 + 44, '#e9e5fc', { round: true }); P.text(px + slot * (inWin[inWin.length - 1] + 1) - 92, topY - 10, 90, 12, 'THIS WINDOW', 8.8, T.net, true, A.E); }
    }
    [0, 0.5, 1].forEach(fq => { const gy = baseY - fq * plotH; P.rect(px, gy, pw, 0.5, T.line); P.text(M + 6, gy - 7, 30, 12, short(maxV * fq), 8.8, T.dim, false, A.E); });
    if (hasAvg) { const ay = yv(avgV); for (let dx = px; dx < px + pw - 4; dx += 8) P.rect(dx, ay, 4, 1, T.amber); }
    const series = (key, col) => {
      let last = null;
      tr.forEach((r, i) => { if (r.missing) { last = null; return; } const pt2 = { x: xs(i), y: yv(r[key]) }; if (last) P.line(last.x, last.y, pt2.x, pt2.y, col, 2.2); last = pt2; });
      tr.forEach((r, i) => { if (!r.missing) P.ell(xs(i), yv(r[key]), 3.4, col, '#ffffff'); });
    };
    series('expense', T.exp); series('income', T.inc);
    tr.forEach((r, i) => {
      const mid = xs(i);
      if (r.missing) { P.text(px + slot * i, baseY - 16, slot, 12, 'n/a', 8.8, T.dim, false, A.C); }
      else if (n <= 8 || (peakB && r === peakB)) {
        const hiIsInc = r.income > r.expense, hv = Math.max(r.income, r.expense), lv = Math.min(r.income, r.expense);
        if (hv > 0) P.text(mid - 22, yv(hv) - 16, 44, 12, short(hv), 8.8, hiIsInc ? T.inc : T.exp, true, A.C);
        if (lv > 0 && yv(lv) < baseY - 18 && Math.abs(yv(lv) - yv(hv)) > 14 && n <= 8) P.text(mid - 22, yv(lv) + 4, 44, 12, short(lv), 8.8, hiIsInc ? T.exp : T.inc, true, A.C);
      }
      P.text(px + slot * i, baseY + 4, slot, 12, trim(r.label, 8), 8.8, i === n - 1 ? T.text : T.muted, i === n - 1, A.C);
      if (!r.missing) {
        const col = Math.abs(r.net) < 0.5 ? T.muted : r.net > 0 ? T.inc : T.exp, pw2 = Math.min(slot - 4, 48);
        if (n <= 8) { P.rect(mid - pw2 / 2, baseY + 22, pw2, 17, Math.abs(r.net) < 0.5 ? T.tn : r.net > 0 ? T.tg : T.tb, { round: true }); P.text(mid - pw2 / 2, baseY + 22, pw2, 17, Math.abs(r.net) < 0.5 ? '0' : sgn(r.net), 8.8, col, true, A.C); }
        else P.text(px + slot * i - 4, baseY + 20, slot + 8, 12, sgn(r.net), 8.8, col, true, A.C);
      }
    });
    const ly = y + H - 22;
    P.ell(M + 18, ly + 6, 3.5, T.inc); P.text(M + 26, ly, 46, 13, 'Income', 8.8, T.muted, false, A.S);
    P.ell(M + 78, ly + 6, 3.5, T.exp); P.text(M + 86, ly, 40, 13, 'Spent', 8.8, T.muted, false, A.S);
    P.text(M + 128, ly, UW - 142, 13, 'pill = net for the ' + unit + (peakB ? ' · peak ' + trim(peakB.label, 8) + ' ' + short(peakV) : '') + (hasAvg ? ' · - - avg' : ''), 8.8, T.muted, false, A.S);
    y += H + G;
  }

  /* ---------- 5b. cause & effect (fishbone): weekly and monthly ---------- */
  if (m.rca) {
    const Q = m.rca, rk = Math.min(3, Q.ranked.length), act = { 'EMIs & bills': 'prepay the costliest loan first', 'Lifestyle': 'cap the top wants category', 'Budget gaps': 'reset the limits that keep breaking', 'Behaviour': 'wait 24 hours before big purchases', 'Small leaks': 'cap the top small-spend category', 'Income': 'log all income, then trim the biggest bone' };
    const FH = 262, H = 40 + FH + 20 + (rk ? 8 + rk * 20 : 0) + (Q.worst ? 34 : 0) + 10;
    panel(M, y, UW, H);
    head(y, 'Cause & effect', 'why money went out ' + Q.scope);
    const fy = y + 40, x0 = M + 18, xe = M + UW - 118, sp = fy + 131, AXs = [x0 + 118, x0 + 208, x0 + 298], BH2 = 34;
    const effCol = FT_RCA_SEV[Q.effect.tone];
    P.line(x0, sp, xe, sp, T.dim, 3);
    P.line(xe - 9, sp - 6, xe, sp, T.dim, 3); P.line(xe - 9, sp + 6, xe, sp, T.dim, 3);
    // effect (head of the fish)
    const hx = xe + 4, hw = M + UW - 12 - hx;
    P.rect(hx, sp - 40, hw, 80, ftMix_(effCol, '#ffffff', 0.88), { border: effCol, bw: 1.4 });
    P.text(hx, sp - 34, hw, 13, Q.effect.head, 8.8, effCol, true, A.C);
    P.text(hx, sp - 18, hw, 20, money(Q.effect.big), 12, T.text, true, A.C);
    P.text(hx, sp + 4, hw, 13, Q.effect.sub, 8.8, T.muted, false, A.C);
    P.text(hx, sp + 18, hw, 13, Q.scope, 8.8, T.dim, false, A.C);
    Q.bones.forEach((b, i) => {
      const top = i < 3, k = i % 3, ax = AXs[k], sx = ax - 40, col = FT_RCA_SEV[b.sev];
      const by = top ? fy : fy + FH - BH2, sy0 = top ? fy + BH2 : by;
      P.line(sx, sy0, ax, sp, col, 2.4);
      [0.28, 0.55, 0.82].forEach((t, j) => {
        const c = b.causes[j]; if (!c) return;
        const ry = sy0 + (sp - sy0) * t, rx = sx + (ax - sx) * t;
        P.line(rx - 76, ry, rx, ry, col, 1);
        P.text(rx - 76, ry - 13, 76, 12, trim(c.label, 14), 8.8, T.text, false, A.S);
      });
      P.rect(sx - 42, by, 84, BH2, ftMix_(col, '#ffffff', 0.86), { round: true, border: col, bw: 1.2 });
      P.text(sx - 42, by + 3, 84, 14, b.name, 9, T.text, true, A.C);
      P.text(sx - 42, by + 17, 84, 13, money(b.total), 8.8, col, true, A.C);
    });
    let ly = fy + FH + 4, lx = M + 18;
    [['Low', 0], ['Watch', 1], ['High', 2], ['Critical', 3]].forEach(l => { P.ell(lx + 4, ly + 7, 3.5, FT_RCA_SEV[l[1]]); P.text(lx + 12, ly, 52, 14, l[0], 8.8, T.muted, false, A.S); lx += 66; });
    ly += 20;
    if (rk) {
      const mx = Q.ranked[0].impact || 1;
      Q.ranked.slice(0, rk).forEach((r, i) => {
        const yy = ly + 8 + i * 20, bone = Q.bones.find(b => b.name === r.name), col = FT_RCA_SEV[bone.sev];
        P.text(M + 18, yy, 92, 14, r.name, 9, T.text, true, A.S);
        P.rect(M + 112, yy + 4, 170, 7, T.track, { round: true });
        P.rect(M + 112, yy + 4, Math.max(5, 170 * r.impact / mx), 7, col, { round: true });
        P.text(M + 290, yy, UW - 304, 14, money(r.impact) + ' · ' + Math.round(r.share * 100) + '%', 9, col, true, A.E);
      });
      ly += 8 + rk * 20;
    }
    if (Q.worst) {
      P.text(M + 18, ly + 2, UW - 36, 13, 'Biggest driver: ' + trim(Q.worst.facts[0], 84), 8.8, T.text, false, A.S);
      P.text(M + 18, ly + 17, UW - 36, 13, 'Fix first: ' + act[Q.worst.name] + '.', 8.8, T.inc, true, A.S);
    }
    y += H + G;
  }

  /* ---------- 6. debt overview (monthly only) ---------- */
  if (m.debt) {
    const D = m.debt, MAXD = 10, dr = D.rows.slice(0, MAXD), dHidden = D.rows.length - dr.length;
    const dH = 40 + 74 + dr.length * 46 + (dHidden > 0 ? 16 : 0) + 8;
    panel(M, y, UW, dH);
    head(y, 'Debt overview', 'as of ' + D.asOf);
    const kw = (UW - 28 - 24) / 4;
    [['TOTAL PENDING', money(D.total), T.exp], ['MONTHLY EMIs', money(D.emi), T.amber], ['AVG INTEREST', D.wRate.toFixed(1) + '%', T.text], ['DEBT-FREE BY', D.freeBy || '—', T.inc]].forEach((k, i) => {
      const kx = M + 14 + i * (kw + 8);
      P.rect(kx, y + 38, kw, 40, T.card2, { round: true });
      P.text(kx + 8, y + 41, kw - 12, 12, k[0], 8.8, T.muted, true, A.S); P.text(kx + 8, y + 54, kw - 12, 20, k[1], 12, k[2], true, A.S);
    });
    let sx = M + 14; const IWd = UW - 28;
    D.cats.forEach((c, i) => { const w = Math.max(2, IWd * c.balance / D.total); P.rect(sx, y + 86, w, 12, FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)]); sx += w; });
    D.cats.slice(0, 4).forEach((c, i) => {
      const lx = M + 14 + i * (IWd / 4);
      P.ell(lx + 4, y + 110, 3.5, FT_PALETTE[i]); P.text(lx + 11, y + 104, IWd / 4 - 12, 12, trim(c.name, 9) + ' ' + short(c.balance), 8.8, T.muted, false, A.S);
    });
    const maxMo = Math.max(1, D.longest);
    dr.forEach((r, i) => {
      const ry = y + 124 + i * 46, hot = r.rate >= 12;
      P.rect(M + 14, ry, UW - 28, 42, T.card2, { round: true });
      P.text(M + 24, ry + 4, UW * 0.42, 15, trim(r.name, 24), 9.4, T.text, true, A.S);
      chip(M + 24, ry + 22, 78, 14, T.tn, trim(r.category, 12), T.sky, 8.8);
      P.text(M + 108, ry + 21, 170, 14, 'EMI ' + money(r.emi) + ' · ' + r.rate + '%' + (hot ? ' 🔥' : ''), 8.8, hot ? T.amber : T.muted, false, A.S);
      P.text(M + UW - 142, ry + 4, 120, 16, money(r.balance), 11, T.exp, true, A.E);
      P.text(M + UW - 190, ry + 21, 168, 14, (r.noPayoff ? 'EMI below interest' : (r.estimated ? '≈ ' : '') + r.months + ' mo left') + ' · ' + Math.round(r.balance / D.total * 100) + '%', 8.8, r.noPayoff ? T.exp : T.text, true, A.E);
      P.rect(M + 24, ry + 37, UW - 48, 3, T.track, { round: true });
      if (!r.noPayoff) P.rect(M + 24, ry + 37, Math.max(4, (UW - 48) * r.months / maxMo), 3, hot ? T.amber : T.sky, { round: true });
    });
    if (dHidden > 0) P.text(M + 14, y + dH - 22, UW - 28, 12, '+ ' + dHidden + ' smaller loans included in the totals above', 8.8, T.muted, false, A.E);
    y += dH + G;
  }

  /* ---------- 7. budget health (rings) ---------- */
  {
    const mp = ftMonthProgress_(m), rowsAll = m.categoryRows;
    const info = rowsAll.map(c => {
      const req = !c.positive && ftIsRequired_(rowsAll, c.category), pct = c.pct;
      const col = pct === null ? T.muted : req ? (pct > 105 ? T.amber : T.sky) : c.positive ? (pct >= 100 ? T.inc : T.amber) : pct > 100 ? T.exp : pct >= 80 ? T.amber : T.inc;
      const rem = c.target - c.actual, pace = mp.elapsed >= 5 && mp.left > 0 ? c.actual / mp.elapsed * mp.dim : null;
      let txt;
      if (pct === null) txt = short(c.actual);
      else if (req) txt = rem > 0.5 ? 'Due ' + short(rem) : rem < -0.5 ? 'Paid +' + short(-rem) : 'Paid ✓';
      else if (c.positive) txt = pct >= 100 ? 'Goal met ✓' : 'To go ' + short(rem);
      else if (rem < 0) txt = 'Over ' + short(-rem);
      else txt = 'Left ' + short(rem);
      const sev = pct === null ? -1 : (!req && !c.positive && pct > 100) ? 4 : req && pct > 105 ? 3 : (!req && !c.positive && pct >= 80) ? 2 : 1;
      return { c: c, req: req, pct: pct, col: col, txt: txt, sev: sev, pace: pace };
    });
    const planned = info.filter(i => i.pct !== null).sort((a, b) => b.sev - a.sev || b.pct - a.pct), noPlan = info.filter(i => i.pct === null && i.c.actual > 0);
    const shown = planned.slice(0, 8), rest = planned.slice(8), moreN = rest.length, rowsN = Math.max(1, Math.ceil(shown.length / 4));
    const CH = 92, H = 44 + rowsN * CH + 44;
    panel(M, y, UW, H);
    head(y, 'Budget health · ' + ftFmtDate_(m.ranges.monthKey + '-01', 'MMM yyyy'), 'day ' + mp.elapsed + ' of ' + mp.dim);
    if (!shown.length) P.text(M + 14, y + 50, UW - 28, 20, 'No category spending or budget data for this month.', 9, T.muted, false, A.S);
    const cw = (UW - 16) / 4;
    shown.forEach((it, i) => {
      const cx = M + 8 + cw * (i % 4) + cw / 2, cy = y + 40 + Math.floor(i / 4) * CH + 28, R = 22, thk = 7;
      P.ring(cx, cy, R, T.track, thk);
      const p = Math.min(it.pct, 100) / 100;
      if (p > 0) dots(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.min(p, 0.999) * 2 * Math.PI, thk, it.col, 0.95);
      if (!it.req && !it.c.positive && mp.left > 0) { const a = -Math.PI / 2 + mp.frac * 2 * Math.PI; P.line(cx + (R - 6) * Math.cos(a), cy + (R - 6) * Math.sin(a), cx + (R + 6) * Math.cos(a), cy + (R + 6) * Math.sin(a), T.text, 1.6); }
      P.text(cx - 24, cy - 7, 48, 14, Math.round(it.pct) + '%', 9.2, it.col, true, A.C);
      P.text(cx - cw / 2 + 2, cy + R + 8, cw - 4, 13, trim(it.c.category, 11), 9, T.text, true, A.C);
      P.text(cx - cw / 2 + 2, cy + R + 21, cw - 4, 12, trim(it.txt, 14), 8.8, it.sev >= 3 ? T.exp : T.muted, false, A.C);
    });
    const ny = y + 40 + rowsN * CH + 2;
    const npTxt = noPlan.length ? 'No plan set: ' + noPlan.slice(0, 3).map(i => trim(i.c.category, 12) + ' ' + short(i.c.actual)).join(' · ') + (noPlan.length > 3 ? ' +' + (noPlan.length - 3) : '') : '';
    const restTxt = moreN > 0 ? 'Also on track: ' + rest.slice(0, 5).map(i => trim(i.c.category, 11) + ' ' + Math.round(i.pct) + '%').join(' · ') + (moreN > 5 ? ' +' + (moreN - 5) : '') : '';
    const lines2 = [restTxt, npTxt].filter(Boolean);
    lines2.forEach((t, i) => P.text(M + 14, ny + i * 13, UW - 28, 13, trim(t, 90), 8.8, T.muted, false, A.S));
    P.text(M + 14, ny + lines2.length * 13, UW - 28, 13, 'ring = plan used · tick = where you should be today', 8.8, T.dim, false, A.S);
    y += H + G;
  }

  /* ---------- 8. deep dive: donut + top categories ---------- */
  {
    const dd = m.deepDive, IW = UW - 28, colL = 176, colR = IW - colL - 12, shares = ins.shares;
    const blockH = c => 32 + Math.max(1, c.subs.length) * 15 + (c.otherCount ? 14 : 0) + 8;
    const rightH = dd.reduce((s, c) => s + blockH(c), 0), leftH = 150 + Math.ceil(Math.min(shares.length, 8) / 2) * 14 + 8;
    const body = Math.max(rightH, leftH, 60), H = 44 + body + 12;
    panel(M, y, UW, H);
    head(y, 'Deep dive · optional spending', cur.expense > 0 ? short(ins.optExp) + ' optional (' + Math.round(ins.optExp / cur.expense * 100) + '%) · ' + short(ins.reqExp) + ' required' : '');
    const dcx = M + 14 + colL / 2, dcy = y + 44 + 66, R = 54, thk = 17;
    const shTot = shares.reduce((a2, s2) => a2 + s2.amount, 0);
    if (shares.length && shTot > 0) {
      P.ring(dcx, dcy, R, T.track, thk);
      let a = -Math.PI / 2;
      shares.forEach((s, i) => { const sw = s.amount / shTot * 2 * Math.PI; if (sw > 0.03) dots(dcx, dcy, R, a + 0.02, a + sw - 0.02, thk, s.required ? '#8590b3' : FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)]); a += sw; });
      P.text(dcx - 40, dcy - 16, 80, 20, short(ins.optExp), 16, T.text, true, A.C);
      P.text(dcx - 40, dcy + 4, 80, 13, 'optional', 8.8, T.muted, false, A.C);
      shares.slice(0, 8).forEach((s, i) => {
        const lx = M + 14 + (i % 2) * (colL / 2), ly = y + 44 + 140 + Math.floor(i / 2) * 14;
        P.ell(lx + 4, ly + 6, 3.5, s.required ? '#8590b3' : FT_PALETTE[Math.min(i, FT_PALETTE.length - 1)]);
        P.text(lx + 11, ly, colL / 2 - 12, 12, trim(s.name, 9) + ' ' + Math.round(s.pct) + '%', 8.8, T.muted, false, A.S);
      });
    } else P.text(M + 14, y + 52, colL, 30, 'No expense transactions in this period.', 9, T.muted, false, A.S, true);
    const rx = M + 14 + colL + 12;
    if (!dd.length) P.text(rx, y + 52, colR, 40, 'No optional spending in this period. Everything spent was a required commitment.', 9, T.muted, false, A.S, true);
    let ry = y + 44;
    dd.forEach((c, i) => {
      const col = FT_PALETTE[i];
      P.rect(rx, ry + 3, 6, 15, col, { round: true });
      P.text(rx + 12, ry + 1, colR * 0.5, 17, trim(c.name, 15), 10, T.text, true, A.S);
      const tag = c.isNew ? 'NEW' : (c.deltaPct !== null ? ftArrow_(c.deltaPct).trim() : '');
      P.text(rx + colR * 0.38, ry + 1, colR * 0.62, 17, money(c.amount), 10, T.text, true, A.E);
      P.text(rx + 12, ry + 15, colR * 0.5, 13, Math.round(c.share) + '% of spend', 8.8, T.muted, false, A.S);
      if (tag) P.text(rx + colR - 90, ry + 15, 90, 13, tag + (c.isNew ? '' : ' vs prior'), 8.8, c.isNew ? T.amber : (c.deltaPct !== null && c.deltaPct > 5 ? T.exp : T.inc), true, A.E);
      let sy = ry + 32;
      if (!c.subs.length) { P.text(rx + 12, sy - 2, colR - 12, 13, 'No subcategory recorded.', 8.8, T.muted, false, A.S); sy += 15; }
      c.subs.forEach(s => {
        P.text(rx + 12, sy - 2, 78, 13, trim(s.name, 10), 8.8, T.muted, false, A.S);
        P.rect(rx + 92, sy + 2, Math.max(3, (colR - 92 - 62) * Math.min(1, s.share / 100)), 6, col, { round: true });
        P.text(rx + colR - 58, sy - 2, 58, 13, short(s.amount), 8.8, T.text, true, A.E);
        sy += 15;
      });
      if (c.otherCount) { P.text(rx + 12, sy - 2, colR - 12, 13, '+ ' + c.otherCount + ' more · ' + money(c.otherAmount), 8.8, T.muted, false, A.S); sy += 14; }
      ry = sy + 8;
    });
    y += H + G;
  }

  /* ---------- 9. rhythm + biggest spends ---------- */
  {
    const IW = UW - 28, hw = (IW - 8) / 2, bh = 176, rb = ins.rhythm.bars, rmax = Math.max(1, ...rb.map(b => b.value));
    const H = bh + 36;
    panel(M, y, UW, H);
    head(y, 'Spending rhythm', 'avg ' + money(ins.avgDay) + ' a day');
    const ly0 = y + 36;
    P.rect(M + 14, ly0, hw, bh - 4, T.card2, { round: true });
    P.text(M + 24, ly0 + 6, hw - 20, 14, ins.rhythm.title.replace('OPTIONAL SPEND BY', 'Optional spend by').replace('DAY', 'day').replace('WEEKDAY', 'weekday'), 9, T.text, true, A.S);
    const rx = M + 24, rw = hw - 20, rBase = ly0 + 104, rH = 58, rs = rw / rb.length, rbw = Math.min(24, rs - 6);
    P.rect(rx, rBase, rw, 0.8, T.dim);
    rb.forEach((b, i) => {
      const mid = rx + i * rs + rs / 2, h = b.value > 0 ? Math.max(3, Math.round(b.value / rmax * rH)) : 1;
      if (b.missing) P.text(rx + i * rs, rBase - 16, rs, 12, 'n/a', 8.8, T.dim, false, A.C);
      else { P.rect(mid - rbw / 2, rBase - h, rbw, h, b.hi ? T.exp : b.value > 0 ? T.sky : T.track, { round: true }); if (b.value > 0) P.text(mid - 20, rBase - h - 14, 40, 12, short(b.value), 8.8, b.hi ? T.exp : T.muted, true, A.C); }
      P.text(rx + i * rs - 2, rBase + 2, rs + 4, 12, b.label, 8.8, T.muted, true, A.C);
      if (b.sub) P.text(rx + i * rs - 2, rBase + 13, rs + 4, 11, b.sub, 8.8, T.dim, false, A.C);
    });
    const sw3 = (hw - 20 - 8) / 3, st = (sx, label, val, col) => { P.rect(sx, ly0 + bh - 42, sw3, 34, T.card, { round: true }); P.text(sx + 5, ly0 + bh - 41, sw3 - 8, 12, label, 8.8, T.muted, true, A.S); P.text(sx + 5, ly0 + bh - 28, sw3 - 8, 16, val, 9.6, col, true, A.S); };
    st(M + 24, 'AVG/DAY', short(ins.avgDay), T.text);
    st(M + 24 + sw3 + 4, 'VS PRIOR', ins.avgDelta === null ? '—' : ftArrow_(ins.avgDelta), ins.avgDelta !== null && ins.avgDelta > 5 ? T.exp : ins.avgDelta !== null && ins.avgDelta < -5 ? T.inc : T.text);
    st(M + 24 + (sw3 + 4) * 2, 'NO-SPEND', ins.noSpendDays + ' of ' + ins.observedDays, T.inc);
    const rx2 = M + 14 + hw + 8;
    P.rect(rx2, ly0, hw, bh - 4, T.card2, { round: true });
    P.text(rx2 + 10, ly0 + 6, hw - 20, 14, 'Biggest optional spends', 9, T.text, true, A.S);
    if (!ins.topTxns.length) P.text(rx2 + 10, ly0 + 34, hw - 20, 16, 'No optional spending in this period.', 8.8, T.muted, false, A.S);
    ins.topTxns.forEach((t, i) => {
      const ty = ly0 + 26 + i * 29, col = FT_PALETTE[i];
      P.rect(rx2 + 10, ty + 2, 5, 22, col, { round: true });
      P.text(rx2 + 21, ty, hw * 0.52, 13, trim(t.label, 14), 9, T.text, true, A.S);
      P.text(rx2 + 21, ty + 12, hw * 0.52, 12, trim(t.category, 9) + ' · ' + ftFmtDate_(t.date, 'd MMM'), 8.8, T.muted, false, A.S);
      P.text(rx2 + hw * 0.5, ty, hw * 0.5 - 10, 13, money(t.amount), 9, T.exp, true, A.E);
      P.text(rx2 + hw * 0.5, ty + 12, hw * 0.5 - 10, 12, Math.round(t.share) + '%', 8.8, T.muted, false, A.E);
    });
    y += H + G;
  }

  /* ---------- 10. where you are losing money ---------- */
  {
    const lk = m.leaks, items = lk.items, rowH = 60, H = 92 + Math.max(1, items.length) * rowH;
    panel(M, y, UW, H);
    P.text(M + 14, y + 10, UW * 0.5, 16, 'Where you’re losing money', 11, T.text, true, A.S);
    chip(M + UW - 236, y + 10, 114, 20, T.exp, 'Fix now ≈ ' + money(lk.recoverable), '#ffffff', 8.8);
    if (lk.trimSave > 0) chip(M + UW - 116, y + 10, 102, 20, T.amber, 'Trim ≈ ' + money(lk.trimSave), '#ffffff', 8.8);
    if (items.length) {
      P.text(M + 14, y + 38, 170, 30, money(lk.totalSave), 22, T.text, true, A.S);
      P.text(M + 150, y + 36, UW - 164, 34, 'recoverable' + (lk.shareOfSpend !== null && lk.shareOfSpend <= 100 ? ' · ' + Math.round(lk.shareOfSpend) + '% of this window’s spend' : '') + '. “Fix now” = fees, double charges, overshoots' + (lk.trimSave > 0 ? '; “Trim” = 30% of optional spend.' : '.'), 8.8, T.muted, false, A.S, true);
    } else P.text(M + 14, y + 40, UW - 28, 20, '✅ No clear leaks found in this period’s records. Keep it up.', 9.6, T.inc, true, A.S);
    const lmax = Math.max(1, ...items.map(x => x.amount));
    items.forEach((it, i) => {
      const ly = y + 78 + i * rowH, col = it.kind === 'hard' ? T.exp : T.amber;
      P.rect(M + 14, ly, UW - 28, rowH - 4, it.kind === 'hard' ? T.tb : T.ta, { round: true });
      P.ell(M + 32, ly + 17, 10, col); P.text(M + 22, ly + 9, 20, 16, String(i + 1), 9, '#ffffff', true, A.C);
      P.text(M + 50, ly + 4, UW - 170, 15, trim(it.title, 40), 9.4, T.text, true, A.S);
      P.text(M + 50, ly + 20, UW - 168, 14, trim(it.detail, 62), 8.8, T.muted, false, A.S);
      P.text(M + 50, ly + 36, UW - 168, 14, '→ ' + trim(it.action, 54), 8.8, it.kind === 'hard' ? '#b3203a' : '#a35f00', true, A.S);
      P.text(M + UW - 126, ly + 4, 104, 16, money(it.amount), 11.5, col, true, A.E);
      P.rect(M + UW - 126, ly + 26, 104, 5, T.track, { round: true }); P.rect(M + UW - 126, ly + 26, Math.max(5, 104 * it.amount / lmax), 5, col, { round: true });
      chip(M + UW - 92, ly + 36, 70, 14, it.kind === 'hard' ? '#ffffff' : '#ffffff', it.kind === 'hard' ? 'FIX NOW' : 'TRIM', col, 8.8);
    });
    y += H + G;
  }

  /* ---------- 11. takeaways ---------- */
  {
    const label = { daily: 'for today & the next few days', weekly: 'for next week', biweekly: 'for the second half of the month', monthly: 'for next month' }[period];
    const take = m.takeaways, rh = 46, H = 44 + Math.max(1, take.length) * rh + 4;
    panel(M, y, UW, H);
    head(y, 'Key takeaways', label);
    if (!take.length) P.text(M + 14, y + 44, UW - 28, 20, 'Not enough recorded data to give advice for this period.', 9, T.muted, false, A.S);
    take.forEach((t, i) => {
      const ty = y + 38 + i * rh;
      P.rect(M + 14, ty, UW - 28, rh - 6, T.card2, { round: true });
      P.rect(M + 22, ty + 8, 24, 24, T.inc, { round: true }); P.text(M + 22, ty + 8, 24, 24, String(i + 1), 10, '#ffffff', true, A.C);
      P.text(M + 56, ty + 1, UW - 82, rh - 8, trim(t, 150), 9, T.text, false, A.S);
    });
    y += H + 8;
  }

  P.text(M, y, UW, 28, m.footer, 8.8, m.stale ? T.amber : T.dim, false, A.C, true);
  y += 30 + 8;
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
