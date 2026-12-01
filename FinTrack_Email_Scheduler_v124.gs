/**
 * FinTrack Multi-Frequency Financial Intelligence Email Scheduler
 * v125.9 — compressed historical snapshots, server-confirmed publishing, stale-history rejection and complete recent daily details; alert-first reports.
 *
 * Compatibility contract:
 * - Daily, weekly, biweekly and monthly reports share one evidence-led executive alert engine.
 * - Existing KPI calculations, scheduler settings, authentication, API actions and data schemas are retained.
 * - Existing FT_REPORT_SECRET / FT_REPORT_CONFIG / FT_REPORT_SNAPSHOT properties remain.
 * - Existing doPost action "publish" and sendDailyFinTrackEmail() daily report are retained.
 * - New schedules use separate properties, triggers and report builders.
 * - Set project timezone to Asia/Kolkata.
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
    .replace(/^FINTRACK_PRIVATE_KEY\\s*=\\s*/i, '')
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
    const result=ack&&ack.requestId===requestId?ack:{ok:false,requestId,error:'No successful server receipt exists for this request. Confirm that this exact Web App deployment includes the latest FinTrack scheduler code.'};
    return ContentService.createTextOutput(callback+'('+JSON.stringify(result)+');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(JSON.stringify({
    service:'FinTrack Financial Intelligence Email Scheduler',
    status:'ready',
    projectTimezone:Session.getScriptTimeZone(),
    reportTimezone:'Asia/Kolkata',
    version:'126.0',
    templateId:'FINTRACK_IMAGE_DASHBOARD_V126_0',
    renderer:'inline-png-dashboard-with-publish-ack'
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

/**
 * Canonical daily renderer. The legacy v118 HTML template has been removed; this function
 * uses the same alert-first content hierarchy as the weekly, biweekly and monthly reports.
 */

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
function renderAccountCards_(accounts, money, esc) {
  if (!accounts || !accounts.length) return '<div class="empty">No account balances are available.</div>';
  const cells = accounts.map(a => {
    const ic = accountIcon_(a.name);
    return '<td width="33.33%" valign="top" style="padding:4px;width:33.33%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:10px;background:#fbfdff"><tr><td style="padding:8px 7px 4px"><span style="display:inline-block;width:23px;height:23px;line-height:23px;text-align:center;border-radius:7px;background:'+ic[2]+';color:'+ic[1]+';font-size:13px">'+ic[0]+'</span><div style="font-size:10px;font-weight:700;color:#334155;line-height:1.25;margin-top:5px;word-break:break-word">'+esc(a.name || 'Account')+'</div><div style="font-size:12px;font-weight:800;color:#172033;margin-top:5px;word-break:break-word">'+esc(money(a.balance))+'</div></td></tr></table></td>';
  });
  let rows='';
  for(let i=0;i<cells.length;i+=3) rows+='<tr>'+cells.slice(i,i+3).join('')+Array(Math.max(0,3-cells.slice(i,i+3).length)).fill('<td width="33.33%" style="padding:4px"></td>').join('')+'</tr>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:5px">'+rows+'</table>';
}
function renderBudgetCards_(items, money, esc) {
  if (!items || !items.length) return '<div class="empty">No category budget data is available.</div>';
  const cells = items.map(c => {
    const actual=Number(c.actual)||0;
    const target=Number(c.target !== undefined ? c.target : (Number(c.planned)||Number(c.required)||0))||0;
    const pct=c.pct !== undefined && c.pct !== null ? Number(c.pct) : (target>0 ? actual/target*100 : null);
    const positive=!!c.positive;
    const tone=pct===null?'slate':(positive?(pct>=100?'green':'amber'):(pct>100?'red':pct>=80?'amber':'green'));
    const color=tone==='green'?'#15803d':tone==='amber'?'#b45309':tone==='red'?'#b91c1c':'#64748b';
    const state=pct===null?(c.status||'No target'):(positive?(pct>=100?'Goal reached':'Goal progress'):(pct>100?'Over budget':pct>=80?'Near limit':'On track'));
    const ic=categoryIcon_(c.category);
    const width=pct===null?0:Math.max(0,Math.min(100,pct));
    return '<td width="33.33%" valign="top" style="padding:4px;width:33.33%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #e2e8f0;border-radius:9px;background:#fff"><tr><td style="padding:8px 7px"><div style="font-size:11px;line-height:1.25;font-weight:700;color:#334155;word-break:break-word"><span style="color:'+ic[1]+';font-size:13px">'+ic[0]+'</span> '+esc(c.category||'Uncategorised')+'</div><div style="font-size:12px;font-weight:800;color:'+color+';margin-top:6px">'+(pct===null?'—':esc(Math.round(pct)+'%'))+'</div><div style="font-size:10px;color:#172033;margin-top:3px;word-break:break-word">'+esc(money(actual))+' <span style="color:#64748b">/ '+(target>0?esc(money(target)):'no target')+'</span></div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px;background:#e9edf3;border-radius:8px"><tr><td width="'+width.toFixed(1)+'%" height="5" bgcolor="'+color+'" style="height:5px;background:'+color+';border-radius:8px;font-size:0;line-height:0">&nbsp;</td><td style="font-size:0;line-height:0">&nbsp;</td></tr></table><div style="font-size:9px;font-weight:700;color:'+color+';margin-top:5px">'+esc(state)+'</div></td></tr></table></td>';
  });
  let rows='';
  for(let i=0;i<cells.length;i+=3) rows+='<tr>'+cells.slice(i,i+3).join('')+Array(Math.max(0,3-cells.slice(i,i+3).length)).fill('<td width="33.33%" style="padding:4px"></td>').join('')+'</tr>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:5px">'+rows+'</table>';
}
function renderMetricCards_(items, money, esc) {
  const iconMap={'Income':['↗','#047857','#d1fae5'],'Expenses':['↘','#b91c1c','#fee2e2'],'Net cash flow':['◈','#2563eb','#dbeafe'],'Total account balance':['▣','#7c3aed','#ede9fe'],'Yesterday':['◷','#0f766e','#ccfbf1'],'This week':['▦','#2563eb','#dbeafe'],'This month':['◉','#7c3aed','#ede9fe'],'Previous week':['↶','#64748b','#f1f5f9'],'This period':['◷','#2563eb','#dbeafe'],'Comparison period':['↔','#64748b','#f1f5f9'],'Change':['↗','#047857','#d1fae5'],'Savings rate':['✦','#047857','#d1fae5'],'Budget utilisation':['◒','#2563eb','#dbeafe'],'Budget exceptions':['⚑','#b45309','#fef3c7'],'EMI / income':['⌁','#7c3aed','#ede9fe']};
  const cells=items.map(m=>{
    const ic=iconMap[m.label]||['•','#64748b','#f1f5f9'];
    return '<td width="50%" valign="top" style="padding:4px;width:50%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc"><tr><td style="padding:9px 10px"><div style="font-size:10px;color:#64748b;line-height:1.3"><span style="display:inline-block;width:20px;height:20px;line-height:20px;text-align:center;border-radius:6px;background:'+ic[2]+';color:'+ic[1]+';font-weight:800;margin-right:5px">'+ic[0]+'</span>'+esc(m.label)+'</div><div style="font-size:14px;line-height:1.25;font-weight:800;color:'+(m.accent==='green'?'#047857':m.accent==='red'?'#b91c1c':m.accent==='amber'?'#b45309':'#172033')+';margin-top:6px;word-break:break-word">'+esc(m.displayValue!==undefined?String(m.displayValue):money(m.value))+'</div>'+(m.sub?'<div style="font-size:9px;line-height:1.35;color:#64748b;margin-top:4px">'+esc(m.sub)+'</div>':'')+'</td></tr></table></td>';
  });
  let rows='';
  for(let i=0;i<cells.length;i+=2) rows+='<tr>'+cells.slice(i,i+2).join('')+(cells.length%2&&i===cells.length-1?'<td width="50%" style="padding:4px"></td>':'')+'</tr>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:5px">'+rows+'</table>';
}

function renderTransactionSummary_(summary, label, money, esc, breakdownRows) {
  const metrics = [
    ['Income', summary.income, '#047857', '↗'],
    ['Expenses', summary.expense, '#b91c1c', '↘'],
    ['Net cash flow', summary.net, summary.net >= 0 ? '#047857' : '#b91c1c', '◈'],
    ['Transactions', summary.count, '#2563eb', '▤']
  ];
  const cells = metrics.map(m => '<td width="25%" valign="top" style="padding:4px;width:25%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fff;border:1px solid #dbe4f0;border-radius:10px"><tr><td style="padding:9px"><div style="font-size:14px;color:'+m[2]+';font-weight:800">'+m[3]+'</div><div style="font-size:9px;color:#64748b;margin-top:4px">'+esc(m[0])+'</div><div style="font-size:13px;color:#172033;font-weight:800;margin-top:4px;word-break:break-word">'+esc(m[0]==='Transactions'?String(m[1]):money(m[1]))+'</div></td></tr></table></td>').join('');
  const breakdown = breakdownRows && breakdownRows.length ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;border-collapse:collapse"><tr><th align="left" style="padding:6px 4px;font-size:10px;color:#64748b">Period</th><th align="right" style="padding:6px 4px;font-size:10px;color:#047857">Income</th><th align="right" style="padding:6px 4px;font-size:10px;color:#b91c1c">Spend</th><th align="right" style="padding:6px 4px;font-size:10px;color:#172033">Net</th></tr>'+breakdownRows.map(r=>'<tr><td style="padding:7px 4px;border-top:1px solid #e2e8f0;font-size:10px;color:#334155">'+esc(r.label)+'</td><td align="right" style="padding:7px 4px;border-top:1px solid #e2e8f0;font-size:10px">'+esc(money(r.income))+'</td><td align="right" style="padding:7px 4px;border-top:1px solid #e2e8f0;font-size:10px">'+esc(money(r.expense))+'</td><td align="right" style="padding:7px 4px;border-top:1px solid #e2e8f0;font-size:10px;font-weight:800;color:'+(r.net>=0?'#047857':'#b91c1c')+'">'+esc(money(r.net))+'</td></tr>').join('')+'</table>' : '';
  return '<div class="panel" style="background:#eff6ff;border-color:#bfdbfe"><div class="section">📊 Transaction summary · '+esc(label)+'</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;width:100%"><tr>'+cells+'</tr></table>'+breakdown+'</div>';
}
function renderKeyTakeaways_(items, esc) {
  const rows=(items||[]).filter(Boolean).slice(0,5);
  return '<div class="panel" style="background:#ecfdf5;border-color:#a7f3d0"><div class="section">✅ Key takeaways</div>'+(rows.length?'<ol class="bullets">'+rows.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol>':'<div class="small">No additional takeaway can be supported by the available records.</div>')+'</div>';
}
function periodBreakdown_(snapshot, start, end, period, money) {
  const rows=[];
  if(period==='daily') {
    const startDate=parseDateKey_(start), endDate=parseDateKey_(end);
    for(let d=new Date(startDate);d<=endDate;d.setDate(d.getDate()+1)) {
      const key=dateKey_(d), sum=summarizePeriod_(snapshot,key,key);
      rows.push({label:key,income:sum.income,expense:sum.expense,net:sum.net});
    }
  } else if(period==='monthly') {
    const endDate=parseDateKey_(end);
    for(let i=2;i>=0;i--){
      const d=new Date(endDate.getFullYear(),endDate.getMonth()-i,1);
      const key=dateKey_(d).slice(0,7), last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();
      const s=key+'-01', e=key+'-'+String(last).padStart(2,'0');
      const sum=summarizePeriod_(snapshot,s,e);
      rows.push({label:key,income:sum.income,expense:sum.expense,net:sum.net});
    }
  } else {
    const startDate=parseDateKey_(start);
    for(let i=0;i<3;i++){
      const s=new Date(startDate); s.setDate(s.getDate()+i*7);
      const e=new Date(s); e.setDate(e.getDate()+6);
      const endDate=parseDateKey_(end); if(e>endDate) e.setTime(endDate.getTime());
      const sum=summarizePeriod_(snapshot,dateKey_(s),dateKey_(e));
      rows.push({label:dateKey_(s)+' – '+dateKey_(e),income:sum.income,expense:sum.expense,net:sum.net});
    }
  }
  return rows;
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

function sendDailyFinTrackEmail() {
  const props = PropertiesService.getScriptProperties();
  const config = JSON.parse(props.getProperty(FT_PROP_CONFIG) || '{}');
  Logger.log('FinTrack report execution started. Enabled=' + !!config.enabled);
  if (!config.enabled) { Logger.log('Skipped: daily email is paused.'); return; }
  if (!Array.isArray(config.recipients) || !config.recipients.length) throw new Error('No recipients configured.');

  const snapshotText = props.getProperty(FT_PROP_SNAPSHOT);
  if (!snapshotText) throw new Error('No FinTrack snapshot has been received yet.');
  const legacySnapshot = JSON.parse(snapshotText);
  let snapshot = legacySnapshot;
  // Daily publishing retains the compact legacy snapshot. The multi-frequency
  // publish path stores the full transaction history separately; merge that history
  // into the latest daily balances/budgets without replacing the current legacy fields.
  try {
    const multiSnapshot = loadMultiSnapshot_().snapshot;
    if (Array.isArray(multiSnapshot.historyRecords) && multiSnapshot.historyRecords.length) {
      const legacyTime=Date.parse(legacySnapshot.generatedAt||'')||0;
      const historyTime=Date.parse(multiSnapshot.generatedAt||'')||0;
      // Both POSTs are built from the same in-memory snapshot. A timestamp mismatch
      // means the historical publish failed or an older multi snapshot is still stored.
      if (legacyTime && historyTime && Math.abs(legacyTime-historyTime) <= 120000) {
        snapshot = Object.assign({}, multiSnapshot, legacySnapshot, {
          historyRecords: multiSnapshot.historyRecords,
          historyTruncated: !!multiSnapshot.historyTruncated,
          generatedAt: legacySnapshot.generatedAt
        });
        Logger.log('Daily report: merged ' + multiSnapshot.historyRecords.length + ' history records from the matching published snapshot.');
      } else {
        snapshot = Object.assign({}, legacySnapshot, { historyRecords: [] });
        Logger.log('Daily report: historical snapshot is stale or from a different publish (' + multiSnapshot.generatedAt + ' vs ' + legacySnapshot.generatedAt + '). Using current daily transaction details only; refusing to merge stale history.');
      }
    }
  } catch (historyLoadErr) {
    Logger.log('Daily report: multi-frequency history unavailable; using the legacy snapshot only. ' + String(historyLoadErr && historyLoadErr.message || historyLoadErr));
  }
  assertFinTrackTimezone_(snapshot);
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
    ? Utilities.formatDate(generated, 'Asia/Kolkata', 'dd MMM yyyy, hh:mm a')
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
  const freshness = stale
    ? '<div style="padding:11px 12px;border-radius:10px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:11px;line-height:1.5"><b>Snapshot may be stale.</b> Last refreshed ' + esc(dateText) + '. Open FinTrack and refresh report data before relying on these figures.</div>'
    : '<div style="font-size:10px;color:#64748b;margin-top:8px">Figures last refreshed ' + esc(dateText) + ' · timezone ' + esc('Asia/Kolkata') + '</div>';
  const intelligence = buildDailyIntelligence_(snapshot, ageHours, money, esc, card);
  const dailyBudgetHtml = renderBudgetCards_((snapshot.categories || []).map(c => ({
    category:c.category, actual:Number(c.actual)||0, target:Number(c.planned)||Number(c.required)||0,
    positive:['positive','saving','savings','goal'].includes(String(c.nature||'').toLowerCase()), status:c.status
  })), money, esc);
  const dailyTotalBalance = (snapshot.accounts || []).reduce((sum,a)=>sum+(Number(a.balance)||0),0);
  const dailyAccountHtml = '<div class="account-total" style="border-top:0;margin-top:0;padding-top:0;padding-bottom:9px;font-size:15px;color:#0f172a"><span>💰 Consolidated balance</span><b>' + esc(money(dailyTotalBalance)) + '</b></div>' + renderAccountCards_(snapshot.accounts || [], money, esc);
  const dailyAsOf = dateKey_(new Date()); // report window follows execution date; freshness is assessed separately.
  const dailyEndDate = parseDateKey_(dailyAsOf);
  const dailyStartDate = new Date(dailyEndDate); dailyStartDate.setDate(dailyStartDate.getDate()-4);
  const dailyStart = dateKey_(dailyStartDate);
  const dailyRangeLabel = 'Last 5 days · ' + dailyStart + ' to ' + dailyAsOf;
  const dailyPeriodSummary = summarizePeriod_(snapshot, dailyStart, dailyAsOf);
  const dailyPrevEndDate = new Date(dailyStartDate); dailyPrevEndDate.setDate(dailyPrevEndDate.getDate()-1);
  const dailyPrevStartDate = new Date(dailyPrevEndDate); dailyPrevStartDate.setDate(dailyPrevStartDate.getDate()-4);
  const dailyPrevSummary = summarizePeriod_(snapshot, dateKey_(dailyPrevStartDate), dateKey_(dailyPrevEndDate));
  logHistoryWindowDiagnostics_('Daily last-5-days', dailyPeriodSummary, dailyStart, dailyAsOf);
  if (!dailyPeriodSummary.historyDiagnostics.total) {
    throw new Error('Daily report not sent: the published snapshot has no transaction history. Publish a fresh historical snapshot from FinTrack; sending zero totals would be misleading.');
  }
  const dailyDeepDiveHtml = renderTopCategoryDeepDive_(dailyPeriodSummary, null, money, esc);
  const dailyTransactionSummary = renderTransactionSummary_(dailyPeriodSummary, 'Last 5 days · '+dailyStart+' to '+dailyAsOf, money, esc, periodBreakdown_(snapshot,dailyStart,dailyAsOf,'daily',money));
  const dailyAlert = buildExecutiveAlert_({ period:'daily', rangeLabel:'Last 5 days · '+dailyStart+' to '+dailyAsOf, income:dailyPeriodSummary.income, expense:dailyPeriodSummary.expense, net:dailyPeriodSummary.net, previousExpense:null, categories:(snapshot.categories||[]).map(c=>({category:c.category, actual:Number(c.actual)||0, target:Number(c.planned)||Number(c.required)||0, positive:['positive','saving','savings','goal'].includes(String(c.nature||'').toLowerCase())})), stale:stale, ageHours:ageHours, money:money, esc:esc });
  const dailyInsightsHtml = (snapshot.insights||[]).slice(0,6).map(x=>'<li>'+esc(x)+'</li>').join('');
  const dailyCautionsHtml = (snapshot.cautions||[]).slice(0,6).map(x=>'<li>'+esc(x)+'</li>').join('');
  const dailyFreshness = stale
    ? '<div class="notice"><b>DATA WARNING:</b> Snapshot is '+(Number.isFinite(ageHours)?ageHours.toFixed(1)+' hours old':'missing a valid timestamp')+'. Refresh FinTrack before relying on these figures.</div>'
    : '<div class="small fresh">Data refreshed '+esc(dateText)+' · '+esc('Asia/Kolkata')+'</div>';
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><style>'+
    'body{margin:0;background:#eef2f7;color:#172033;font-family:Arial,Helvetica,sans-serif}.wrap{max-width:620px;margin:auto;padding:10px}.hero{background:#111827;color:#fff;border-radius:16px;padding:18px;margin-bottom:10px}.eyebrow{font-size:10px;letter-spacing:1.4px;color:#c4b5fd;font-weight:800}.title{font-size:17px;font-weight:800;margin-top:6px}.sub{font-size:10px;color:#cbd5e1;margin-top:5px}.panel{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:13px;margin-bottom:10px}.section{font-size:13px;font-weight:800;margin:0 0 7px}.muted,.small{font-size:10px;color:#64748b;line-height:1.5}.fresh{margin:0 2px 9px}.notice{padding:10px;background:#fff7ed;border:1px solid #fed7aa;border-radius:9px;color:#9a3412;font-size:11px;margin-bottom:9px}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.metric{min-width:0;padding:11px;border:1px solid #e2e8f0;border-radius:11px;background:#f8fafc}.metric-label{font-size:10px;color:#64748b}.metric-value{font-size:15px;font-weight:800;margin-top:5px;overflow-wrap:anywhere}.line-row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid #edf0f4;font-size:12px}.line-row:last-child{border:0}.line-name{min-width:0;overflow-wrap:anywhere}.line-row b{white-space:nowrap;font-size:12px}.small{font-size:10px}.account-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:9px}.account-card{min-width:0;border:1px solid #e2e8f0;border-radius:10px;padding:9px;background:#fbfdff}.account-top{display:flex;align-items:center;gap:6px;min-width:0}.account-icon,.category-icon{display:inline-flex;align-items:center;justify-content:center;width:25px;height:25px;border-radius:8px;font-size:14px;flex:0 0 25px}.account-name{font-size:10px;font-weight:700;color:#334155;overflow-wrap:anywhere}.account-value{font-size:12px;font-weight:800;color:#172033;margin-top:8px;overflow-wrap:anywhere}.account-total{display:flex;justify-content:space-between;gap:8px;border-top:1px solid #cbd5e1;margin-top:8px;padding-top:9px;font-size:11px;font-weight:800}.budget-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:9px}.budget-card{min-width:0;border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#fff}.budget-card-head{display:flex;align-items:center;gap:6px;min-width:0}.budget-category{font-size:11px;font-weight:700;color:#334155;flex:1;min-width:0;overflow-wrap:anywhere}.budget-percent{font-size:12px;white-space:nowrap}.budget-amounts{display:flex;align-items:baseline;gap:4px;flex-wrap:wrap;margin-top:8px;font-size:11px}.budget-amounts span{font-size:9px;color:#64748b}.budget-status{font-size:9px;font-weight:700;margin-top:6px}.slate{color:#64748b}.bar{height:5px;background:#e9edf3;border-radius:20px;overflow:hidden;margin-top:7px}.bar span{display:block;height:100%;border-radius:20px}.bar-green{background:#10b981}.bar-amber{background:#f59e0b}.bar-red{background:#ef4444}.bullets{padding-left:17px;margin:7px 0 0}.bullets li{font-size:11px;line-height:1.5;margin:0 0 6px}@media(max-width:420px){.account-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.budget-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:320px){.account-grid,.budget-grid,.metrics{grid-template-columns:1fr}.wrap{padding:7px}.panel{padding:11px}.metric-value{font-size:14px}}</style></head><body><div class="wrap">'+
    '<div class="hero"><div class="eyebrow">FINTRACK · FINANCIAL BRIEF</div><div class="title">Daily financial brief</div><div class="sub">'+esc(dailyRangeLabel)+'</div><div class="sub">Alert first. Numbers and next steps.</div></div>'+
    dailyAlert + dailyFreshness + dailyTransactionSummary +
    '<div class="panel" style="background:#f0fdfa;border-color:#99f6e4"><div class="section">🏦 Account balances</div>'+dailyAccountHtml+'</div>'+
    '<div class="panel" style="background:#fffdf5;border-color:#fde68a"><div class="section">🎯 Category budgets and spending</div>'+dailyBudgetHtml+'</div>'+
    dailyDeepDiveHtml +
    renderKeyTakeaways_([
      dailyPeriodSummary.net<0?'Expenses exceeded income by '+money(Math.abs(dailyPeriodSummary.net))+' over the last five days.':'Income exceeded expenses by '+money(dailyPeriodSummary.net)+' over the last five days.',
      (snapshot.categories||[]).filter(c=>Number(c.planned)>0&&Number(c.actual)>Number(c.planned)).sort((a,b)=>(Number(b.actual)-Number(b.planned))-(Number(a.actual)-Number(a.planned))).slice(0,2).map(c=>c.category+' is '+money(Number(c.actual)-Number(c.planned))+' over its planned amount.').join(' '),
      'Largest recorded spending categories: '+Object.entries(dailyPeriodSummary.categories).sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>x[0]+' '+money(x[1])).join(', ')+'.',
      (snapshot.recurringReview||[]).filter(r=>/overdue|due soon|approaching/i.test(String(r.status||''))).slice(0,2).map(r=>r.name+' '+String(r.status||'needs review')+' · '+money(r.amount)+'.').join(' ')
    ],esc) +
    '<div class="small" style="text-align:center;padding:7px 5px 12px">Transfers are excluded from income and expense totals. This report is based on FinTrack records, not bank reconciliation.</div>'+
    '</div></body></html>';
  const dailyAlertPosition=html.indexOf(dailyAlert);
  const dailySummaryPosition=html.indexOf('Transaction summary · Last 5 days');
  if (!dailyAlert || dailyAlertPosition < 0 || dailySummaryPosition < 0 || dailyAlertPosition >= dailySummaryPosition) {
    throw new Error('V125.6 daily template validation failed: alert must precede the last-5-days summary.');
  }

  const dailyBudgetModel = (snapshot.categories || []).map(c => ({category:c.category||'Uncategorised',actual:Number(c.actual)||0,target:Number(c.planned)||Number(c.required)||0,planned:Number(c.planned)||0,required:Number(c.required)||0,positive:['positive','saving','savings','goal'].includes(String(c.nature||'').toLowerCase()),nature:c.nature||''}));
  const dailyRows = periodBreakdown_(snapshot,dailyStart,dailyAsOf,'daily',money);
  const dailyTakeaways = dailyKeyTakeaways_(dailyPeriodSummary,dailyBudgetModel);
  const dailyImages = buildDashboardImages_({title:'Daily Financial Brief',rangeLabel:dailyRangeLabel,summary:dailyPeriodSummary,previous:dailyPrevSummary,rows:dailyRows,accounts:snapshot.accounts||[],budgets:dailyBudgetModel,deepDive:dailyPeriodSummary,takeaways:dailyTakeaways,money:money,currency:currencySymbol_(snapshot.currency)});
  const subject = 'FinTrack Daily Financial Review — ' + (snapshot.month || Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM'));
  Logger.log('Validated ' + recipients.length + ' recipients. Snapshot age hours=' + ageHours.toFixed(1));
  recipients.forEach(recipient => {
    Logger.log('Submitting daily report to ' + recipient);
    MailApp.sendEmail({
      to: recipient,
      subject,
      htmlBody: dashboardImagesHtml_(dailyImages),
      inlineImages: dailyImages.inlineImages,
      body: 'FinTrack Daily Financial Brief. This email contains an inline dashboard image. If images are blocked, open the attached report or enable image display.'
    });
    Logger.log('Gmail accepted send request for ' + recipient);
  });
  Logger.log('FinTrack daily report send process completed for ' + recipients.length + ' recipient(s).');
}

/**
 * Daily KPI and financial-intelligence engine. The shared executive alert is rendered separately.
 * Read-only: derives alerts and KPIs from the existing published snapshot only.
 * Missing inputs are labelled unavailable; no missing value is treated as zero evidence.
 */
function buildDailyIntelligence_(snapshot, ageHours, money, esc, card) {
  const alerts = [];
  const recommendations = [];
  const income = Number(snapshot.monthIncome);
  const expense = Number(snapshot.monthExpense);
  const net = Number(snapshot.monthNetFlow);
  const week = Number(snapshot.weekExpense);
  const priorWeek = Number(snapshot.previousWeekExpense);
  const totalCash = Number(snapshot.totalCash);
  const incomeKnown = Number.isFinite(income) && income > 0;
  const expenseKnown = Number.isFinite(expense) && expense >= 0;
  const netKnown = Number.isFinite(net);
  const pct = (a, b) => b > 0 ? a / b * 100 : null;
  const add = (severity, title, evidence, action, confidence) => alerts.push({severity, title, evidence, action, confidence});
  const severityRank = {Critical:0, High:1, Medium:2, Monitor:3};

  if (!Number.isFinite(ageHours) || ageHours > 36) {
    add('High', 'Financial data is stale', 'The latest published snapshot is ' + (Number.isFinite(ageHours) ? ageHours.toFixed(1) + ' hours old' : 'missing a valid refresh timestamp') + '.', 'Open FinTrack, sync your latest transactions and use Refresh financial snapshot now. Review any transactions entered after the last refresh.', 'High');
  }
  if (netKnown && net < 0) {
    add('High', 'Month-to-date cash flow is negative', 'Recorded expenses exceed recorded income by ' + money(Math.abs(net)) + '.', 'Check whether the gap is caused by missing income, a one-off purchase or recurring spending. Protect essential payments before reducing discretionary limits.', incomeKnown ? 'High' : 'Moderate');
  } else if (!incomeKnown) {
    add('Medium', 'Income baseline is missing', 'No positive month-to-date income is available in this snapshot; savings-rate and affordability KPIs cannot be assessed.', 'Confirm that salary and other income entries are recorded and categorized correctly before relying on cash-flow conclusions.', 'High');
  }

  (Array.isArray(snapshot.categories) ? snapshot.categories : []).forEach(c => {
    const actual = Number(c.actual), planned = Number(c.planned), required = Number(c.required);
    const isSaving = ['positive','saving','savings','goal'].indexOf(String(c.nature || '').toLowerCase()) >= 0;
    if (isSaving || !Number.isFinite(actual) || planned <= 0) return;
    const used = actual / planned * 100;
    if (used > 100) {
      add('High', String(c.category || 'A budget category') + ' is over its planned limit', 'Recorded spending is ' + used.toFixed(1) + '% of plan (' + money(actual) + ' actual vs ' + money(planned) + ' planned; excess ' + money(actual-planned) + ').', 'Review the transactions in this category. Separate essential or one-off costs from controllable spending before changing the budget.', 'High');
    } else if (used >= 85) {
      add('Medium', String(c.category || 'A budget category') + ' is approaching its planned limit', 'Recorded spending has reached ' + used.toFixed(1) + '% of plan with ' + money(Math.max(0, planned-actual)) + ' remaining.', 'Check days remaining in the month and any essential payments still due. Set a practical remaining-period guardrail.', 'High');
    }
    if (required > 0 && actual < required && used < 85) {
      // Required amount is a planning field, not an unpaid-bill indicator; no alert is raised.
    }
  });

  if (Number.isFinite(week) && priorWeek > 0) {
    const change = (week-priorWeek)/priorWeek*100;
    if (change >= 25 && week-priorWeek >= 500) {
      add('Medium', 'Weekly spending has accelerated', 'This week’s recorded spending is ' + change.toFixed(1) + '% higher than the previous 7-day comparison (' + money(week) + ' vs ' + money(priorWeek) + ').', 'Open the largest recent transactions and category breakdown. Confirm whether the increase is planned, seasonal or avoidable; a higher total alone does not prove overspending.', 'Moderate');
    }
  }

  const debts = Array.isArray(snapshot.debtPosition) ? snapshot.debtPosition : [];
  const debtReviews = Array.isArray(snapshot.debtReview) ? snapshot.debtReview : [];
  const emiTotal = (debts.length ? debts : debtReviews).reduce((sum, d) => sum + Math.max(0, Number(d.emi) || 0), 0);
  const emiRatio = incomeKnown && emiTotal > 0 ? emiTotal / income * 100 : null;
  if (emiRatio !== null && emiRatio >= 40) {
    add('High', 'Recorded EMI commitments are heavy relative to income', 'Listed monthly EMIs total ' + money(emiTotal) + ', equal to ' + emiRatio.toFixed(1) + '% of recorded month-to-date income. This is a screening ratio, not a lender affordability assessment.', 'Verify all EMI amounts and income completeness. Review upcoming due dates and preserve cash for essentials; do not prepay debt without checking liquidity, fees and loan terms.', 'Moderate');
  } else if (emiRatio !== null && emiRatio >= 30) {
    add('Medium', 'EMI commitments need a cash-flow check', 'Listed monthly EMIs total ' + money(emiTotal) + ' (' + emiRatio.toFixed(1) + '% of recorded month-to-date income).', 'Check whether the next EMI dates are covered after essential bills and normal living costs.', 'Moderate');
  }

  (Array.isArray(snapshot.recurringReview) ? snapshot.recurringReview : []).forEach(r => {
    const status = String(r.status || '');
    if (/overdue/i.test(status)) add('High', 'Payment requires verification: ' + String(r.name || 'Recurring payment'), 'FinTrack flags this item as overdue for ' + String(r.due || 'an earlier date') + ' at ' + money(r.amount) + '. This is not bank confirmation.', 'Check the bank or biller directly. If paid, record the payment in FinTrack; if unpaid, confirm the due amount and date.', 'Moderate');
    else if (/due soon|approaching/i.test(status)) add('Medium', 'Upcoming payment: ' + String(r.name || 'Recurring payment'), 'A saved recurring item of ' + money(r.amount) + ' is marked ' + status + ' (due ' + String(r.due || 'date not available') + ').', 'Keep this amount reserved and verify the due date and payment status with the biller.', 'Moderate');
  });

  if (Number.isFinite(totalCash) && totalCash < 0) {
    add('High', 'Calculated account balance is negative', 'The combined balance across listed FinTrack accounts is ' + money(totalCash) + '.', 'Check account opening balances, transfers and duplicate transactions. Reconcile against bank balances before making decisions.', 'Moderate');
  }

  alerts.sort((a,b) => severityRank[a.severity]-severityRank[b.severity]);
  if (!alerts.length) {
    alerts.push({severity:'Monitor', title:'No high-priority exception detected', evidence:'The available snapshot did not trigger the current cash-flow, budget, spending-acceleration or payment-review thresholds.', action:'Continue recording transactions and review the next refresh. Absence of an alert does not mean every account or bill has been reconciled.', confidence:'Moderate'});
  }

  const savingsRate = incomeKnown && netKnown ? net/income*100 : null;
  const budgetRows = (Array.isArray(snapshot.categories) ? snapshot.categories : []).filter(c => !(['positive','saving','savings','goal'].indexOf(String(c.nature || '').toLowerCase()) >= 0) && Number(c.planned) > 0 && Number.isFinite(Number(c.actual)));
  const overCount = budgetRows.filter(c => Number(c.actual) > Number(c.planned)).length;
  const nearCount = budgetRows.filter(c => Number(c.actual) / Number(c.planned) >= .85 && Number(c.actual) <= Number(c.planned)).length;
  const budgetUtil = budgetRows.length ? budgetRows.reduce((s,c)=>s+Math.max(0,Number(c.actual)||0),0) / budgetRows.reduce((s,c)=>s+Number(c.planned),0) * 100 : null;
  const kpis = [
    card('Savings rate', savingsRate === null ? 'Unavailable' : savingsRate.toFixed(1) + '%', 'Net cash flow ÷ recorded income', savingsRate === null ? '#64748b' : savingsRate >= 20 ? '#047857' : savingsRate >= 0 ? '#b45309' : '#b91c1c'),
    card('Budget utilisation', budgetUtil === null ? 'Unavailable' : budgetUtil.toFixed(1) + '%', budgetRows.length + ' spending categories with planned limits', budgetUtil === null ? '#64748b' : budgetUtil > 100 ? '#b91c1c' : budgetUtil >= 85 ? '#b45309' : '#047857'),
    card('Budget exceptions', String(overCount) + ' over · ' + String(nearCount) + ' near', 'Over plan / at least 85% used', overCount ? '#b91c1c' : nearCount ? '#b45309' : '#047857'),
    card('EMI / income', emiRatio === null ? 'Unavailable' : emiRatio.toFixed(1) + '%', emiRatio === null ? 'Needs recorded EMI and income' : money(emiTotal) + ' listed monthly EMI', emiRatio === null ? '#64748b' : emiRatio >= 40 ? '#b91c1c' : emiRatio >= 30 ? '#b45309' : '#047857')
  ].join('');

  const alertHtml = alerts.slice(0,8).map(a => {
    const colors = a.severity === 'High' || a.severity === 'Critical' ? ['#fee2e2','#991b1b'] : a.severity === 'Medium' ? ['#fef3c7','#92400e'] : ['#e2e8f0','#334155'];
    return '<div style="padding:12px;border:1px solid #e2e8f0;border-radius:11px;margin:0 0 8px;background:#fff">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><b style="font-size:12px;color:#172033">' + esc((a.severity === 'High' || a.severity === 'Critical') ? 'ACTION REQUIRED: ' + a.title : a.severity === 'Medium' ? 'WARNING: ' + a.title : a.title) + '</b><span style="white-space:nowrap;padding:3px 7px;border-radius:12px;background:' + colors[0] + ';color:' + colors[1] + ';font-size:10px;font-weight:700">' + esc(a.severity) + '</span></div>' +
      '<div style="font-size:11px;color:#475569;line-height:1.5;margin-top:6px"><b>Evidence:</b> ' + esc(a.evidence) + '</div>' +
      '<div style="font-size:11px;color:#334155;line-height:1.5;margin-top:5px"><b>' + ((a.severity === 'High' || a.severity === 'Critical') ? 'DO THIS NOW:' : 'NEXT ACTION:') + '</b> ' + esc(a.action) + '</div>' +
      '<div style="font-size:9px;color:#64748b;margin-top:5px">Evidence confidence: ' + esc(a.confidence) + '</div></div>';
  }).join('');

  const actionList = alerts.filter(a => a.severity !== 'Monitor').slice(0,3).map(a =>
    '<li style="font-size:11px;color:#334155;line-height:1.5;margin:0 0 6px">' + esc(a.action) + '</li>'
  ).join('');
  const recommendationsHtml = actionList || '<li style="font-size:11px;color:#334155;line-height:1.5">Maintain regular transaction updates and verify upcoming commitments.</li>';
  const highest = alerts[0].severity;
  const criticalCount = alerts.filter(a => a.severity === 'Critical' || a.severity === 'High').length;
  const warningCount = alerts.filter(a => a.severity === 'Medium').length;
  const healthy = highest === 'Monitor';
  const alertTone = healthy ? ['#dcfce7','#166534','#bbf7d0'] : (highest === 'Critical' || highest === 'High') ? ['#fee2e2','#991b1b','#fca5a5'] : ['#fef3c7','#92400e','#fcd34d'];
  const alertHeadline = healthy ? 'NO MATERIAL EXCEPTION DETECTED' : (highest === 'Critical' ? 'CRITICAL FINANCIAL ALERT' : highest === 'High' ? 'ACTION REQUIRED — FINANCIAL RISK DETECTED' : 'WARNING — FINANCIAL REVIEW REQUIRED');
  const alertSummary = healthy
    ? 'Your recorded figures are within the current alert thresholds. Keep the discipline going; this is a clean monitoring result, not a bank reconciliation.'
    : criticalCount + ' high-priority issue(s) and ' + warningCount + ' warning(s) need attention. Do not treat the available balance as fully available until the issues below are checked.';
  const alertsHtml = '<div class="panel" style="background:' + alertTone[0] + ';border:2px solid ' + alertTone[2] + '">' +
    '<div style="font-size:11px;font-weight:900;letter-spacing:1.1px;color:' + alertTone[1] + '">FINTRACK · DAILY ALERT</div>' +
    '<div style="font-size:19px;line-height:1.25;font-weight:900;color:' + alertTone[1] + ';margin-top:6px">' + esc(alertHeadline) + '</div>' +
    '<div style="font-size:12px;line-height:1.55;color:' + alertTone[1] + ';margin-top:7px">' + esc(alertSummary) + '</div>' +
    '<div style="font-size:14px;font-weight:900;color:' + alertTone[1] + ';margin:15px 0 8px">' + (healthy ? 'STATUS CHECK' : 'ISSUES THAT NEED YOUR ATTENTION') + '</div>' + alertHtml +
    '</div>';
  const kpiHtml = '<div class="panel" style="border-color:#cbd5e1">' +
    '<div style="font-size:13px;font-weight:800;color:#172033">📈 Financial KPIs</div>' +
    '<div style="font-size:11px;color:#64748b;margin-top:3px">Measured against recorded FinTrack data. Unavailable metrics are not estimated.</div>' +
    '<div class="grid" style="margin-top:10px">' + kpis + '</div></div>';
  const intelligenceHtml = '<div class="panel" style="border-color:#cbd5e1">' +
    '<div style="font-size:16px;font-weight:800;color:#172033">Financial intelligence · what the numbers mean</div>' +
    '<div style="font-size:11px;color:#64748b;margin-top:3px">Prioritised actions based on the exceptions and trends detected above.</div>' +
    '<div style="font-size:15px;font-weight:800;color:#172033;margin:15px 0 5px">Your next moves</div><ol style="padding-left:18px;margin:6px 0">' + recommendationsHtml + '</ol>' +
    (healthy ? '<div style="font-size:12px;font-weight:700;color:#166534;margin-top:10px">Keep doing what is working. Maintain transaction discipline and protect your savings progress.</div>' : '<div style="font-size:12px;font-weight:800;color:#991b1b;margin-top:10px">Do not ignore these signals. Resolve the high-priority items before making discretionary spending decisions.</div>') +
    '<div style="font-size:9px;color:#64748b;line-height:1.5;margin-top:8px">Thresholds are review signals, not financial advice. EMI ratio is indicative and may be distorted if month-to-date income is incomplete. Payment alerts are not bank-confirmed.</div>' +
    '</div>';
  return { alertsHtml, kpiHtml, intelligenceHtml };
}

/**
 * One executive-alert format shared by daily, weekly, biweekly and monthly mail.
 * The first paragraph is a plain-English executive summary; supporting cards state
 * the measured issue and the concrete behaviour/action expected.
 */
function buildExecutiveAlert_(o) {
  const period = o.period || 'daily';
  const money = o.money, esc = o.esc;
  const cats = (o.categories || []).filter(c => !c.positive && Number(c.actual) > 0)
    .sort((a,b) => Number(b.actual)-Number(a.actual));
  const over = cats.filter(c => Number(c.target)>0 && Number(c.actual)>Number(c.target))
    .sort((a,b)=>(b.actual-b.target)-(a.actual-a.target));
  const shopping = cats.filter(c => /shop|clothing|apparel|fashion|beauty|accessor|gadgets?|electronics|online purchase/i.test(String(c.category))).sort((a,b)=>b.actual-a.actual)[0];
  const education = cats.filter(c => /education|school|college|tuition|course|training|books?|fees/i.test(String(c.category))).sort((a,b)=>b.actual-a.actual)[0];
  const top = cats[0];
  const issues = [];
  let severity='Monitor', headline='GOOD CONTROL — KEEP IT UP', summary='Your recorded spending is within the current alert thresholds. Keep this discipline going and protect money reserved for upcoming essentials. This is a clean monitoring result, not a bank reconciliation.', action='Continue recording transactions and protect the money already allocated to upcoming bills and savings.';
  const push = (level,title,evidence,next) => issues.push({level,title,evidence,next});

  if (o.stale) {
    severity='High'; headline='YOUR FINANCIAL DATA IS OUT OF DATE';
    summary='This report is based on a stale snapshot ('+(Number.isFinite(o.ageHours)?o.ageHours.toFixed(1)+' hours old':'refresh timestamp missing')+'). Do not make spending decisions from figures that may be incomplete.';
    push('High','Refresh your FinTrack data','The snapshot is '+(Number.isFinite(o.ageHours)?o.ageHours.toFixed(1)+' hours old':'missing a valid timestamp')+'.','Open FinTrack, sync transactions and refresh the financial snapshot before acting on the totals.');
  }
  if (Number(o.net)<0) {
    severity='High'; headline='YOU SPENT MORE THAN YOU EARNED';
    const categoryBreakdown=cats.slice(0,3).map(c=>c.category+' '+money(c.actual)).join(', ');
    summary='You are short by '+money(Math.abs(o.net))+' for '+period+'. Your recorded expenses were '+money(o.expense)+' against income of '+money(o.income)+'. '+(categoryBreakdown?'The biggest recorded expense areas are '+categoryBreakdown+'. ':'')+'This cannot become a habit.';
    const deficitAction=shopping?'Shopping is one of the recorded spending areas: stop all non-essential shopping now. ':'Stop adding non-essential purchases now. ';
    push('High','Spending exceeded recorded income by '+money(Math.abs(o.net)), 'Income '+money(o.income)+' · expenses '+money(o.expense)+' · gap '+money(Math.abs(o.net))+'. '+(categoryBreakdown?'Largest categories: '+categoryBreakdown+'.':''), deficitAction+'Check the listed categories, identify what can be cancelled or reduced, and confirm that all income has been recorded.');
  }
  if (over.length) {
    over.slice(0,3).forEach(c=>{
      const excess=c.actual-c.target, pct=c.actual/c.target*100;
      const isShopping=/shop|clothing|apparel|fashion|beauty|accessor|gadgets?|electronics|online purchase/i.test(c.category);
      const isEducation=/education|school|college|tuition|course|training|books?|fees/i.test(c.category);
      if (isShopping) {
        severity='High'; headline='SHOPPING IS OVER BUDGET — STOP SPENDING';
        summary='You have spent '+money(c.actual)+' on '+c.category+' against a '+money(c.target)+' limit. You are '+money(excess)+' over ('+pct.toFixed(0)+'% used). Do not buy more clothes, gadgets or non-essential items this period.';
        push('High',c.category+' has exceeded its limit by '+money(excess),money(c.actual)+' spent against '+money(c.target)+' planned ('+pct.toFixed(0)+'% used).','No more discretionary shopping until the next budget period. Cancel pending orders, avoid browsing sale offers and do not move money from essentials to fund more shopping.');
      } else if (isEducation) {
        if (severity==='Monitor' || severity==='Medium') severity='Medium';
        headline='EDUCATION COSTS NEED A CLOSER CHECK';
        summary='Education spending has reached '+money(c.actual)+' against '+money(c.target)+' planned, exceeding the target by '+money(excess)+'. Education can be important, but extra fees, add-on courses and purchases still need a clear reason.';
        push('Medium',c.category+' is '+money(excess)+' above plan',money(c.actual)+' spent against '+money(c.target)+' planned ('+pct.toFixed(0)+'% used).','Check the fee receipt and what the additional amount covers. Keep essential tuition or exam costs protected, but pause optional courses, subscriptions and duplicate materials until you confirm they are necessary.');
      } else {
        if (severity==='Monitor') severity='High';
        headline=c.category.toUpperCase()+' IS OVER ITS BUDGET';
        summary=c.category+' has used '+pct.toFixed(0)+'% of its planned amount: '+money(c.actual)+' spent against '+money(c.target)+'. That leaves an overspend of '+money(excess)+'.';
        push('High',c.category+' exceeded its planned amount by '+money(excess),money(c.actual)+' actual versus '+money(c.target)+' planned.','Open this category’s transactions, identify the specific purchases causing the excess, and stop or defer controllable spending. Do not cut essential needs blindly.');
      }
    });
  } else if (shopping && Number(shopping.target)>0 && shopping.actual/shopping.target>=.85) {
    if (severity==='Monitor') severity='Medium';
    headline='SHOPPING BUDGET IS ALMOST USED';
    summary='You have already spent '+money(shopping.actual)+' of '+money(shopping.target)+' on '+shopping.category+'. Only '+money(Math.max(0,shopping.target-shopping.actual))+' remains. Stop browsing for non-essential purchases until the next period.';
    push('Medium',shopping.category+' is close to its limit',money(shopping.actual)+' of '+money(shopping.target)+' used.','Do not make another discretionary purchase unless it is already planned and fits within the remaining amount.');
  }
  if (education && Number(education.target)>0 && education.actual/education.target>=.85 && education.actual<=education.target) {
    if (severity==='Monitor') severity='Medium';
    if (headline==='NO MATERIAL ISSUE DETECTED') {
      headline='EDUCATION BUDGET IS NEAR ITS LIMIT';
      summary='Education spending is '+money(education.actual)+' of '+money(education.target)+' ('+(education.actual/education.target*100).toFixed(0)+'%). Before paying for anything additional, verify what is compulsory and what can wait.';
    }
    push('Medium',education.category+' is nearing its planned amount',money(education.actual)+' of '+money(education.target)+' used.','Prioritise compulsory fees and exam requirements. Check optional classes, add-ons and repeat purchases before approving more spending.');
  }
  if (o.previousExpense>0 && o.expense>o.previousExpense*1.2 && o.expense-o.previousExpense>=500) {
    const delta=o.expense-o.previousExpense, pct=(delta/o.previousExpense)*100;
    if (severity==='Monitor') severity='Medium';
    if (headline==='NO MATERIAL ISSUE DETECTED') {
      headline='SPENDING HAS JUMPED';
      summary='Your expenses increased by '+money(delta)+' ('+pct.toFixed(0)+'%) versus the comparison period. The largest categories are '+cats.slice(0,2).map(c=>c.category+' ('+money(c.actual)+')').join(' and ')+'. Find the reason before this becomes your new normal.';
    }
    push('Medium','Expenses increased '+pct.toFixed(0)+'% versus the comparison period',money(o.expense)+' now versus '+money(o.previousExpense)+' previously.','Review the largest categories and transactions. Separate one-off essential costs from repeat discretionary spending; reduce the latter first.');
  }
  if (severity==='Monitor' && top && top.actual>0) {
    summary='No category has crossed its saved limit and recorded cash flow is '+(Number(o.net)>=0?'positive by '+money(o.net):'negative by '+money(Math.abs(o.net)))+'. Your largest expense category is '+top.category+' at '+money(top.actual)+'. Keep an eye on it, but do not mistake the largest category for a problem by itself.';
  }
  if (!issues.length) push('Monitor','No material exception detected','No recorded cash-flow deficit or saved category-budget breach was identified in this period.','Keep recording transactions and review the largest category before the next report.');

  const color = severity==='High' || severity==='Critical' ? ['#fee2e2','#991b1b','#fca5a5'] : severity==='Medium' ? ['#fef3c7','#92400e','#fcd34d'] : ['#dcfce7','#166534','#bbf7d0'];
  const label = period==='daily'?'DAILY':period==='weekly'?'WEEKLY':period==='biweekly'?'BIWEEKLY':'MONTHLY';
  const cards=issues.slice(0,3).map(x=>'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:7px;background:#fff;border:1px solid '+color[2]+';border-radius:9px"><tr><td width="28" valign="top" style="padding:9px 0 8px 9px;font-size:16px;color:'+color[1]+'">'+(x.level==='High'||x.level==='Critical'?'⛔':x.level==='Medium'?'⚠':'✓')+'</td><td style="padding:9px 10px 8px 5px"><div style="font-size:11px;font-weight:800;line-height:1.35;color:#172033">'+esc(x.title)+'</div><div style="font-size:10px;line-height:1.4;color:#475569;margin-top:4px">'+esc(x.evidence)+'</div><div style="font-size:10px;line-height:1.4;color:#172033;margin-top:5px"><b>'+(x.level==='High'||x.level==='Critical'?'DO THIS NOW':'NEXT STEP')+' →</b> '+esc(x.next)+'</div></td></tr></table>').join('');
  return '<div class="panel" style="background:'+color[0]+';border:1px solid '+color[2]+'"><div style="font-size:9px;font-weight:900;letter-spacing:1px;color:'+color[1]+'">'+(severity==='High'||severity==='Critical'?'⛔ ACTION REQUIRED':severity==='Medium'?'⚠ WATCH CLOSELY':'✓ ON TRACK')+' · '+label+' · '+esc(o.rangeLabel||'')+'</div><div style="font-size:16px;line-height:1.25;font-weight:900;color:'+color[1]+';margin-top:5px">'+esc(headline)+'</div><div style="font-size:11px;line-height:1.45;color:'+color[1]+';margin-top:5px">'+esc(summary)+'</div>'+cards+'</div>';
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
      // True biweekly cadence: every two weeks on Monday (not merely the 15th monthly).
      builder.everyWeeks(2).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).nearMinute(minute).create();
    } else if (key === 'monthly') {
      // Monthly cadence: first day of each month.
      builder.onMonthDay(1).atHour(hour).nearMinute(minute).create();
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
  assertFinTrackTimezone_(snapshot);
  const generated = new Date(snapshot.generatedAt || 0);
  const ageHours = generated.getTime() ? (Date.now() - generated.getTime()) / 3600000 : Infinity;
  const staleHours = period === 'weekly' ? 72 : 96;
  const range = getReportRange_(period, new Date());
  const previousRange = getPreviousReportRange_(period, range);
  const current = summarizePeriod_(snapshot, range.start, range.end);
  const previous = summarizePeriod_(snapshot, previousRange.start, previousRange.end);
  logHistoryWindowDiagnostics_(period+' current window', current, range.start, range.end);
  if (!current.historyDiagnostics.total) throw new Error(period+' report not sent: the published historical snapshot contains no transaction records. Publish a fresh history snapshot; zero totals would be misleading.');
  const money = n => currencySymbol_(snapshot.currency) + ' ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const esc = html_;
  const title = period === 'weekly' ? 'Weekly Financial Review' : period === 'biweekly' ? 'Biweekly Financial Review' : 'Monthly Financial Review';
  const comparisonLabel = period === 'weekly' ? 'Previous 3 weeks' : period === 'biweekly' ? 'Previous 3 weeks' : 'Previous 3 months';
  const rangeText = range.start + ' to ' + range.end;
  const stale = ageHours > staleHours;
  const freshness = stale
    ? '<div class="notice"><b>Data may be out of date.</b> The latest FinTrack snapshot is ' + esc(ageHours.toFixed(1)) + ' hours old. Refresh FinTrack and save again for the latest figures.</div>'
    : '<div class="fresh">Snapshot updated ' + esc(Utilities.formatDate(generated, 'Asia/Kolkata', 'dd MMM yyyy, hh:mm a')) + ' · ' + esc('Asia/Kolkata') + '</div>';

  // Category completion is measured against the saved monthly target, using actual
  // transactions from the first of that month through the report period end.
  const budgetMonthKey = range.monthKey;
  const budgetEntry = (snapshot.budgetHistory || []).find(x => x.month === budgetMonthKey);
  const budgets = budgetEntry && Array.isArray(budgetEntry.categories) ? budgetEntry.categories : (Array.isArray(snapshot.categories) ? snapshot.categories : []);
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
  }).sort((a,b) => {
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
    '<div class="metric" style="display:inline-block;vertical-align:top;box-sizing:border-box;width:48.5%;margin:0 1% 8px 0;font-size:12px"><div class="metric-label">' + esc(label) + '</div><div class="metric-value ' + accent + '">' + esc(money(value)) + '</div><div class="metric-compare">' + esc(moneyDelta(value, prior)) + '</div></div>';

  const accountHtml = '<div class="account-total" style="border-top:0;margin-top:0;padding-top:0;padding-bottom:9px;font-size:15px;color:#0f172a"><span>💰 Consolidated balance</span><b>' + esc(money(totalAccountBalance)) + '</b></div>' + renderAccountCards_(accountRows, money, esc);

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

  const budgetHtml = renderBudgetCards_(categoryRows, money, esc);
  const deepDiveHtml = renderTopCategoryDeepDive_(current, previous, money, esc);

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
  const periodAlert = buildExecutiveAlert_({ period:period, rangeLabel:rangeText, income:current.income, expense:current.expense, net:current.net, previousExpense:previous.expense, categories:categoryRows.map(c=>({category:c.category,actual:c.actual,target:c.target,positive:c.positive})), stale:stale, ageHours:ageHours, money:money, esc:esc });
  const freshnessDate = snapshot.accountBalancesAsOf || (snapshot.generatedAt ? Utilities.formatDate(generated, 'Asia/Kolkata', 'dd MMM yyyy') : 'unknown date');
  const monthlySummaryStartDate = parseDateKey_(range.end);
  monthlySummaryStartDate.setMonth(monthlySummaryStartDate.getMonth()-2,1);
  const monthlySummaryStart = dateKey_(new Date(monthlySummaryStartDate.getFullYear(),monthlySummaryStartDate.getMonth(),1));
  const summaryForEmail = period==='monthly' ? summarizePeriod_(snapshot,monthlySummaryStart,range.end) : current;
  const summaryLabel = period==='monthly' ? 'Last 3 months · '+monthlySummaryStart+' to '+range.end : 'Last 3 weeks · '+rangeText;
  const historyNote = snapshot.historyTruncated
    ? '<p class="small warning">Some older transactions were omitted from the published history; comparisons may be incomplete.</p>' : '';
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><style>' +
    'body{margin:0;background:#eef2f7;color:#172033;font-family:Arial,Helvetica,sans-serif}.wrap{max-width:620px;margin:auto;padding:10px}.hero{background:#111827;color:#fff;border-radius:16px;padding:18px;margin-bottom:10px}.eyebrow{font-size:10px;letter-spacing:1.4px;color:#c4b5fd;font-weight:800}.title{font-size:17px;font-weight:800;margin-top:6px}.sub{font-size:10px;color:#cbd5e1;margin-top:5px}.panel{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:13px;margin-bottom:10px}.section{font-size:14px;font-weight:800;margin:0 0 4px}.muted,.small{font-size:10px;color:#64748b;line-height:1.5}.fresh{font-size:10px;color:#64748b;margin-bottom:9px}.notice{padding:9px;background:#fff7ed;border:1px solid #fed7aa;border-radius:9px;color:#9a3412;font-size:11px;margin-bottom:9px}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.metric{min-width:0;padding:11px;border:1px solid #e2e8f0;border-radius:11px;background:#f8fafc}.metric-label{font-size:10px;color:#64748b}.metric-value{font-size:15px;font-weight:800;margin-top:5px;overflow-wrap:anywhere}.green{color:#047857}.red{color:#b91c1c}.amber{color:#b45309}.metric-compare{font-size:10px;color:#64748b;margin-top:5px;line-height:1.35}.line-row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid #edf0f4;font-size:12px}.line-row:last-child{border:0}.line-name{min-width:0;overflow-wrap:anywhere}.line-row b{white-space:nowrap;font-size:12px}.budget-row{padding:9px 0;border-bottom:1px solid #edf0f4}.budget-row:last-child{border:0}.budget-head,.budget-foot{display:flex;justify-content:space-between;gap:8px;font-size:11px}.budget-head b{white-space:nowrap}.budget-foot{font-size:9px;color:#64748b;margin-top:5px}.bar{height:6px;background:#e9edf3;border-radius:20px;overflow:hidden;margin-top:6px}.bar span{display:block;height:100%;border-radius:20px}.bar-green{background:#10b981}.bar-amber{background:#f59e0b}.bar-red{background:#ef4444}.account-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:9px}.account-card{min-width:0;border:1px solid #e2e8f0;border-radius:10px;padding:9px;background:#fbfdff}.account-top{display:flex;align-items:center;gap:6px;min-width:0}.account-icon,.category-icon{display:inline-flex;align-items:center;justify-content:center;width:25px;height:25px;border-radius:8px;font-size:14px;flex:0 0 25px}.account-name{font-size:10px;font-weight:700;color:#334155;overflow-wrap:anywhere}.account-value{font-size:12px;font-weight:800;color:#172033;margin-top:8px;overflow-wrap:anywhere}.account-total{display:flex;justify-content:space-between;gap:8px;border-top:1px solid #cbd5e1;margin-top:8px;padding-top:9px;font-size:11px;font-weight:800}.budget-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:9px}.budget-card{min-width:0;border:1px solid #e2e8f0;border-radius:10px;padding:10px;background:#fff}.budget-card-head{display:flex;align-items:center;gap:6px;min-width:0}.budget-category{font-size:11px;font-weight:700;color:#334155;flex:1;min-width:0;overflow-wrap:anywhere}.budget-percent{font-size:12px;white-space:nowrap}.budget-amounts{display:flex;align-items:baseline;gap:4px;flex-wrap:wrap;margin-top:8px;font-size:11px}.budget-amounts span{font-size:9px;color:#64748b}.budget-status{font-size:9px;font-weight:700;margin-top:6px}.slate{color:#64748b}.bar{height:5px;background:#e9edf3;border-radius:20px;overflow:hidden;margin-top:7px}.bar span{display:block;height:100%;border-radius:20px}.bullets{padding-left:17px;margin:7px 0 0}.bullets li{font-size:11px;line-height:1.5;margin:0 0 6px}.empty{font-size:11px;color:#64748b}.warning{color:#b45309}@media(max-width:420px){.account-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.budget-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:320px){.account-grid,.budget-grid,.metrics{grid-template-columns:1fr}.wrap{padding:7px}.panel{padding:11px}.metric-value{font-size:14px}}</style></head><body><div class="wrap">' +
    '<div class="hero"><div class="eyebrow">FINTRACK · FINANCIAL BRIEF</div><div class="title">' + esc(title) + '</div><div class="sub">' + esc(rangeText) + '</div><div class="sub">Compared with ' + esc(previousRange.start + ' to ' + previousRange.end) + '</div></div>' +
    // The alert is part of the primary email body and is deliberately the first
    // content block after the masthead. Do not append it later as an overlay.
    '<!-- FINTRACK_EXECUTIVE_ALERT_START -->' + periodAlert + '<!-- FINTRACK_EXECUTIVE_ALERT_END -->' + freshness +
    '<!-- FINTRACK_KPI_BODY_START -->' +
    renderTransactionSummary_(summaryForEmail, period==='monthly'?summaryLabel:'Last 3 weeks · '+rangeText, money, esc,
      periodBreakdown_(snapshot, period==='monthly'?dateKey_(new Date(parseDateKey_(range.end).getFullYear(),parseDateKey_(range.end).getMonth()-2,1)):range.start, range.end, period==='monthly'?'monthly':'weekly', money)) +
    '<div class="panel" style="background:#f0fdfa;border-color:#99f6e4"><div class="section">🏦 Account balances</div><div class="muted">Consolidated current balance, followed by every account</div>' + accountHtml + '</div>' +
    '<div class="panel" style="background:#fffdf5;border-color:#fde68a"><div class="section">🎯 Planned budget vs current status · all categories</div><div class="muted">Monthly targets compared with month-to-date recorded spending</div>' + budgetHtml + '</div>' +
    deepDiveHtml +
    renderKeyTakeaways_([current.net<0?'Expenses exceeded income by '+money(Math.abs(current.net))+' during this report window.':'Income exceeded expenses by '+money(current.net)+' during this report window.', review.join(' '), changes.join(' '), 'Largest spending categories: '+topExpenseCategories.map(x=>x[0]+' '+money(x[1])).join(', ')+'.'],esc) +
        historyNote + '<div class="small" style="text-align:center;padding:7px 5px 12px">Transfers are excluded from income and expense totals. Category progress is measured against saved monthly targets. Account balances are current snapshot balances, not historical period-end balances. FinTrack is a tracking aid, not regulated financial advice. </div>' +
    '</div></body></html>';

  // Validate explicit structural markers, not fragile CSS/heading text. The previous
  // guard searched for an obsolete "Cash flow" fragment that does not match this
  // renderer's styled "💹 Cash-flow KPIs" heading, causing valid periodic reports to fail.
  const alertStart = html.indexOf('<!-- FINTRACK_EXECUTIVE_ALERT_START -->');
  const alertEnd = html.indexOf('<!-- FINTRACK_EXECUTIVE_ALERT_END -->');
  const kpiStart = html.indexOf('<!-- FINTRACK_KPI_BODY_START -->');
  if (!periodAlert || alertStart < 0 || alertEnd < 0 || kpiStart < 0 ||
      alertStart >= alertEnd || alertEnd >= kpiStart ||
      html.indexOf('FINTRACK_EXECUTIVE_ALERT_START') < 0) {
    throw new Error('Alert-first template validation failed: explicit alert/KPI markers are missing or out of order.');
  }

  const dashboardBudgets = categoryRows.map(c=>({category:c.category,actual:c.actual,target:c.target,planned:c.planned,required:c.required,positive:c.positive}));
  const dashboardRows = periodBreakdown_(snapshot, period==='monthly'?dateKey_(new Date(parseDateKey_(range.end).getFullYear(),parseDateKey_(range.end).getMonth()-2,1)):range.start, range.end, period==='monthly'?'monthly':'weekly', money);
  const dashboardTakeaways = dailyKeyTakeaways_(current,dashboardBudgets);
  const dashboardImages = buildDashboardImages_({title:title,rangeLabel:rangeText,summary:current,previous:previous,rows:dashboardRows,accounts:accountRows,budgets:dashboardBudgets,deepDive:current,takeaways:dashboardTakeaways,money:money,currency:currencySymbol_(snapshot.currency)});
  recipients.forEach(recipient => MailApp.sendEmail({
    to: recipient, subject: 'FinTrack ' + title + ' — ' + range.start + ' to ' + range.end,
    htmlBody: dashboardImagesHtml_(dashboardImages),
    inlineImages: dashboardImages.inlineImages,
    body: title + '. Period ' + rangeText + '. Income ' + money(current.income) + ', expenses ' + money(current.expense) + ', net cash flow ' + money(current.net) + '. This email contains an inline dashboard image.'
  }));
  Logger.log(period + ' compact report sent to ' + recipients.length + ' recipient(s). Period=' + rangeText + '; comparison=' + previousRange.start + ' to ' + previousRange.end + '; snapshotAgeHours=' + ageHours.toFixed(1));
}

function getReportRange_(period, now) {
  const y = now.getFullYear(), m = now.getMonth();
  const end = new Date(y,m,now.getDate()); end.setHours(0,0,0,0);
  if (period === 'weekly' || period === 'biweekly') {
    const start = new Date(end); start.setDate(start.getDate()-20);
    return { start:dateKey_(start), end:dateKey_(end), monthKey:dateKey_(end).slice(0,7) };
  }
  const start = new Date(y,m,1);
  return { start:dateKey_(start), end:dateKey_(end), monthKey:dateKey_(start).slice(0,7) };
}

function getPreviousReportRange_(period, current) {
  const start = parseDateKey_(current.start);
  if (period === 'weekly' || period === 'biweekly') {
    const prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate()-1);
    const prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate()-20);
    return { start:dateKey_(prevStart), end:dateKey_(prevEnd) };
  }
  if (period === 'monthly') {
    const prevStart = new Date(start.getFullYear(), start.getMonth()-3, 1);
    const prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate()-1);
    return { start:dateKey_(prevStart), end:dateKey_(prevEnd) };
  }
  const end = parseDateKey_(current.end);
  const days = Math.round((end - start) / 86400000) + 1;
  const prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
  const prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate() - days + 1);
  return { start: dateKey_(prevStart), end: dateKey_(prevEnd) };
}

function renderTopCategoryDeepDive_(current, previous, money, esc) {
  const top = Object.entries((current && current.categories) || {})
    .filter(x => Number(x[1]) > 0).sort((a,b) => b[1]-a[1]).slice(0,3);
  if (!top.length) return '<div class="panel"><div class="section">🔎 Deep dive · top spending categories</div><div class="empty">No expense transactions are available for this reporting period.</div></div>';
  const cards = top.map(entry => {
    const category = entry[0], amount = Number(entry[1]) || 0, key = String(category).trim().toLowerCase();
    const subs = Object.entries(((current || {}).subcategories || {})[key] || {}).sort((a,b) => b[1]-a[1]);
    const priorAmount = Number((((previous || {}).categories) || {})[category]) || 0;
    const delta = priorAmount > 0 ? ((amount-priorAmount)/priorAmount*100) : null;
    const subRows = subs.map(sub => {
      const subName = sub[0], subAmount = Number(sub[1]) || 0, share = amount > 0 ? subAmount/amount*100 : 0;
      const priorSub = Number(((((previous || {}).subcategories || {})[key] || {})[subName])) || 0;
      const trend = priorSub > 0 ? ' · ' + (subAmount >= priorSub ? '↑ ' : '↓ ') + Math.abs((subAmount-priorSub)/priorSub*100).toFixed(0) + '% vs prior' : '';
      const detailMap = ((((current || {}).subcategoryCommentDetails || {})[key] || {})[subName]) || {};
      const notes = Object.entries(detailMap).sort((a,b) => (Number(b[1] && b[1].amount)||0)-(Number(a[1] && a[1].amount)||0));
      const noteHtml = notes.length
        ? '<div style="margin:4px 0 7px 10px;padding-left:7px;border-left:2px solid #cbd5e1">' + notes.map(note => {
            const detail = note[1] || {};
            return '<div style="font-size:9px;line-height:1.4;color:#64748b;margin:3px 0">“' + esc(note[0]) + '” · ' + esc(money(detail.amount)) + ' · ' + Number(detail.count || 0) + ' transaction(s)</div>';
          }).join('') + '</div>'
        : '';
      return '<tr><td colspan="3" style="padding:7px 4px 2px;border-top:1px solid #edf2f7"><div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start"><b style="font-size:10px;color:#334155">' + esc(subName) + '</b><span style="font-size:10px;font-weight:700;color:#172033;white-space:nowrap">' + esc(money(subAmount)) + '</span></div><div style="font-size:9px;color:#64748b;margin-top:2px">' + share.toFixed(1) + '% of category' + esc(trend) + '</div>' + noteHtml + '</td></tr>';
    }).join('');
    const trend = delta === null ? '' : (delta > 0 ? ' ↑ ' + delta.toFixed(0) + '% vs prior' : ' ↓ ' + Math.abs(delta).toFixed(0) + '% vs prior');
    const table = subs.length
      ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="font-size:9px;color:#64748b;padding:4px">Every recorded subcategory</th><th align="right" style="font-size:9px;color:#64748b;padding:4px">Spend</th><th align="right" style="font-size:9px;color:#64748b;padding:4px">Share</th></tr>' + subRows + '</table>'
      : '<div style="font-size:10px;color:#64748b;padding:8px 2px">No subcategory or note detail was recorded for this category in the selected period.</div>';
    return '<td width="33.33%" valign="top" style="padding:4px;width:33.33%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:10px;background:#fff"><tr><td style="padding:9px"><div style="font-size:12px;font-weight:800;color:#2563eb">' + esc(category) + '</div><div style="font-size:15px;font-weight:800;color:#172033;margin-top:4px">' + esc(money(amount)) + '</div><div style="font-size:9px;color:#64748b;margin:3px 0 7px">' + (current.expense > 0 ? (amount/current.expense*100).toFixed(1) + '% of period spend' : '') + esc(trend) + '</div>' + table + '</td></tr></table></td>';
  }).join('');
  const emptyCells = top.length < 3 ? Array(3-top.length).fill('<td width="33.33%" style="padding:4px"></td>').join('') : '';
  return '<div class="panel" style="background:#f5f3ff;border-color:#ddd6fe"><div class="section">🔎 Deep dive · top 3 spending categories</div><div class="muted">All recorded subcategories are shown for each leading category, including their spend share, comparison where available, and transaction comments/notes.</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:7px"><tr>' + cards + emptyCells + '</tr></table></div>';
}

function dashboardImagesHtml_(images) {
  const intro = html_(images.textSummary || 'FinTrack financial dashboard');
  const key = images.keys && images.keys[0];
  const imgTag = key
    ? '<div style="margin:0 auto;max-width:720px;border:1px solid #d6cfc2;border-radius:12px;overflow:hidden;background:#faf7f2"><img src="cid:' + key + '" alt="FinTrack financial dashboard" width="720" style="display:block;width:100%;max-width:720px;height:auto;border:0"></div>'
    : '';
  return '<!doctype html><html><body style="margin:0;padding:12px;background:#f5f0e8;font-family:Arial,Helvetica,sans-serif"><div style="max-width:720px;margin:0 auto 10px;color:#292524;font-size:13px;line-height:1.5">' + intro + '</div>' + imgTag + '</body></html>';
}
function dailyKeyTakeaways_(summary,budgets) {
  const out=[];
  if(summary.net<0) out.push('Expenses exceed income by '+summary.net.toLocaleString('en-IN',{maximumFractionDigits:0})+'. Protect essential bills and pause avoidable spending.');
  else out.push('Income exceeds expenses by '+summary.net.toLocaleString('en-IN',{maximumFractionDigits:0})+'. Reserve upcoming essentials before assigning the surplus.');
  const over=(budgets||[]).filter(b=>!b.positive&&b.target>0&&b.actual>b.target).sort((a,b)=>(b.actual-b.target)-(a.actual-a.target));
  if(over.length) out.push(over.slice(0,2).map(b=>b.category+' is '+Math.round(b.actual/b.target*100)+'% of plan; review the transactions and stop avoidable excess.').join(' '));
  else out.push('No saved budget category is over target in the available data.');
  return out.slice(0,4);
}
function buildDashboardImages_(model) {
  if (typeof SlidesApp==='undefined' || typeof UrlFetchApp==='undefined' || typeof DriveApp==='undefined') {
    throw new Error('Inline PNG dashboard requires Google Slides, Drive, and UrlFetchApp services. Authorize the requested scopes before sending.');
  }
  const templateId = String(typeof FT_DASHBOARD_TEMPLATE_ID !== 'undefined' ? FT_DASHBOARD_TEMPLATE_ID : '').trim();
  if (!templateId || templateId === 'INSERT_SLIDES_TEMPLATE_ID_HERE') {
    throw new Error('Set FT_DASHBOARD_TEMPLATE_ID to your Google Slides template presentation ID before sending.');
  }

  const money=model.money||function(v){return String(v||0);};
  const moneyText=n=>money(Number(n)||0);
  const trimText=(str,max)=>{const s=String(str==null?'':str).trim();return s.length>max?s.slice(0,max-1)+'…':s;};
  const shortNum=v=>{
    const n=Math.abs(Number(v)||0);
    if(n>=1000000) return (n/1000000).toFixed(1)+'M';
    if(n>=1000) return (n/1000).toFixed(n>=10000?0:1)+'k';
    return String(Math.round(n));
  };
  const shortLabel=lbl=>{
    const s=String(lbl||'').trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5,10);
    if(/^\d{4}-\d{2}$/.test(s)) return s.slice(2);
    const rangeMatch=s.match(/^(\d{4}-\d{2}-\d{2})\s*[–-]/);
    if(rangeMatch) return rangeMatch[1].slice(5,10);
    return trimText(s,8);
  };

  const copyFile = DriveApp.getFileById(templateId).makeCopy('FinTrack temporary email dashboard');
  const presId = copyFile.getId();
  const pres = SlidesApp.openById(presId);
  const pageW = pres.getPageWidth();
  const pageH = pres.getPageHeight();
  const slide = pres.getSlides()[0];
  slide.getPageElements().forEach(e=>e.remove());
  slide.getBackground().setSolidFill('#f4efe6');

  const accounts=(model.accounts||[]).slice().sort((a,b)=>(Number(b.balance)||0)-(Number(a.balance)||0));
  const budgets=(model.budgets||[]).slice().sort((a,b)=>{
    const ap=(Number(a.target)||0)>0?(Number(a.actual)||0)/Number(a.target):-1;
    const bp=(Number(b.target)||0)>0?(Number(b.actual)||0)/Number(b.target):-1;
    return bp-ap;
  });
  const summary=model.summary||{income:0,expense:0,net:0,count:0};
  const previous=model.previous||null;
  const trendRows=(model.rows||[]).slice(-5);
  // Resolve deep-dive data from either the nested model or period summary.
  // summarizePeriod_() returns these fields at the summary's top level.
  const deepDive = model.deepDive || {};
  const categoryData =
    deepDive.categories ||
    model.categories ||
    (model.summary && model.summary.categories) ||
    {};

  const subcategoryData =
    deepDive.subcategories ||
    model.subcategories ||
    (model.summary && model.summary.subcategories) ||
    {};

  const subcategoryCommentData =
    deepDive.subcategoryComments ||
    model.subcategoryComments ||
    (model.summary && model.summary.subcategoryComments) ||
    {};

  // Normalize category keys to avoid case and whitespace mismatches.
  const normalizeCategoryKey = value =>
    String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');

  // Find a category bucket without relying on exact key casing.
  const findCategoryBucket = (source, category) => {
    const target = normalizeCategoryKey(category);
    const entry = Object.entries(source || {}).find(
      ([key]) => normalizeCategoryKey(key) === target
    );
    return entry ? entry[1] : {};
  };

  const topCats = Object.entries(categoryData)
    .filter(entry => Number(entry[1]) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 3);
  const takeaways=(model.takeaways||[]).filter(Boolean).slice(0,4);

  function card(x,y,w,h,fill,borderColor){
    const sh=slide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE,x,y,w,h);
    sh.getFill().setSolidFill(fill||'#fffdf9');
    if(borderColor){sh.getBorder().getLineFill().setSolidFill(borderColor);sh.getBorder().setWeight(1);}
    else{sh.getBorder().setTransparent();}
    return sh;
  }
  function bar(x,y,w,h,fill){
    const sh=slide.insertShape(SlidesApp.ShapeType.RECTANGLE,x,y,w,h);
    sh.getFill().setSolidFill(fill);
    sh.getBorder().setTransparent();
    return sh;
  }
  function txt(x,y,w,h,text,size,color,bold,align){
    const sh=slide.insertTextBox(String(text==null?'':text),x,y,w,h);
    sh.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
    const t=sh.getText();
    const st=t.getTextStyle();
    st.setFontFamily('Arial');
    st.setFontSize(size||10);
    st.setForegroundColor(color||'#1c1917');
    st.setBold(!!bold);
    if(align){t.getParagraphStyle().setParagraphAlignment(align);}
    return sh;
  }
  function alertInfo(){
    const over=budgets.filter(b=>!b.positive&&Number(b.target)>0&&Number(b.actual)>Number(b.target)).sort((a,b)=>(b.actual-b.target)-(a.actual-a.target));
    if(over.length){const b=over[0];return {badge:'⛔ ACTION REQUIRED',title:trimText(String(b.category)+' is over budget by '+moneyText(b.actual-b.target),48),body:trimText(moneyText(b.actual)+' spent vs '+moneyText(b.target)+' planned ('+Math.round(b.actual/b.target*100)+'% used) — pause avoidable spend in this category.',95),bg:'#fef2f2',border:'#fca5a5',accent:'#dc2626',fg:'#991b1b',bodyColor:'#7f1d1d'};}
    if(summary.net<0)return {badge:'⛔ ACTION REQUIRED',title:'Deficit cash flow detected for this period',body:trimText('Outflows exceed inflows by '+moneyText(Math.abs(summary.net))+'. Protect essential bills and review top spending drivers below.',95),bg:'#fef2f2',border:'#fca5a5',accent:'#dc2626',fg:'#991b1b',bodyColor:'#7f1d1d'};
    const near=budgets.filter(b=>!b.positive&&Number(b.target)>0&&Number(b.actual)/Number(b.target)>=0.85).sort((a,b)=>(b.actual/b.target)-(a.actual/a.target));
    if(near.length){const b=near[0];return {badge:'⚠️ WATCH CLOSELY',title:trimText(String(b.category)+' is approaching its budget limit',48),body:trimText(Math.round(b.actual/b.target*100)+'% of planned target used ('+moneyText(b.actual)+' / '+moneyText(b.target)+'). Keep remaining spend controlled.',95),bg:'#fffbeb',border:'#fcd34d',accent:'#d97706',fg:'#92400e',bodyColor:'#78350f'};}
    return {badge:'✅ ON TRACK',title:'All spending categories are within planned limits',body:'Positive control across recorded budgets. Reserve upcoming essentials before allocating surplus.',bg:'#ecfdf5',border:'#6ee7b7',accent:'#059669',fg:'#065f46',bodyColor:'#064e3b'};
  }

  const margin = 14;
  const gap = 8;
  const usableW = pageW - margin * 2;
  const headerH = 44;
  const bannerH = 48;
  const panelHdrH = 26;
  const footerH = 18;

  const accCols = 3;
  const accRows = Math.max(1, Math.ceil(accounts.length / accCols));
  const catCols = 2;
  const catRows = Math.max(1, Math.ceil(budgets.length / catCols));
  const maxSubCount = topCats.length
    ? Math.max(
        1,
        ...topCats.map(entry => {
          const subcategories = findCategoryBucket(subcategoryData, entry[0]);
          return Object.keys(subcategories || {}).filter(
            key => Number(subcategories[key]) > 0
          ).length;
        })
      )
    : 1;

  let heroRowH = 146;
  let accRowH = 30;
  let catRowH = 32;
  let subRowH = 36;
  let ddHeadH = 68;
  let deepDiveH = panelHdrH + ddHeadH + maxSubCount * subRowH + 10;
  let tkRowH = 27;
  let takeawayH = panelHdrH + Math.max(1, takeaways.length) * tkRowH + 10;

  const fixedH = margin + headerH + gap + bannerH + gap * 5 + footerH + 8;
  const availFlexH = Math.max(340, pageH - fixedH);
  const accPanelBase = panelHdrH + accRows * accRowH + 10;
  const catPanelBase = panelHdrH + catRows * catRowH + 10;
  const totalFlex = heroRowH + accPanelBase + catPanelBase + deepDiveH + takeawayH;

  let fontScale = 1;
  if (totalFlex > availFlexH) {
    const scale = availFlexH / totalFlex;
    heroRowH = Math.max(108, Math.floor(heroRowH * scale));
    accRowH = Math.max(19, Math.floor(accRowH * scale));
    catRowH = Math.max(21, Math.floor(catRowH * scale));
    subRowH = Math.max(25, Math.floor(subRowH * scale));
    tkRowH = Math.max(18, Math.floor(tkRowH * scale));
    ddHeadH = Math.max(52, Math.floor(ddHeadH * scale));
    deepDiveH = panelHdrH + ddHeadH + maxSubCount * subRowH + 8;
    takeawayH = panelHdrH + Math.max(1, takeaways.length) * tkRowH + 8;
    fontScale = Math.max(0.75, Math.min(1, scale));
  } else if (availFlexH > totalFlex) {
    const upScale = Math.min(1.45, availFlexH / totalFlex);
    heroRowH = Math.floor(heroRowH * Math.min(1.28, upScale));
    accRowH = Math.floor(accRowH * upScale);
    catRowH = Math.floor(catRowH * upScale);
    subRowH = Math.floor(subRowH * upScale);
    tkRowH = Math.floor(tkRowH * upScale);
    ddHeadH = Math.floor(ddHeadH * Math.min(1.22, upScale));
    deepDiveH = panelHdrH + ddHeadH + maxSubCount * subRowH + 10;
    takeawayH = panelHdrH + Math.max(1, takeaways.length) * tkRowH + 10;
    fontScale = Math.min(1.18, 1 + (upScale - 1) * 0.45);
  }
  const fs = pt => Math.round(pt * fontScale * 10) / 10;

  let curY = margin;

  // Header
  card(margin, curY, usableW, headerH, '#292524', '#b45309');
  bar(margin + 1, curY + 6, 4, headerH - 12, '#f59e0b');
  txt(margin + 14, curY + 4, usableW * 0.60, headerH - 8, '📊 FinTrack  ·  ' + model.title, 15.5, '#faf7f2', true, SlidesApp.ParagraphAlignment.START);
  txt(margin + usableW * 0.60, curY + 4, usableW * 0.38, headerH - 8, '🗓️ ' + model.rangeLabel, 10, '#fde68a', true, SlidesApp.ParagraphAlignment.END);
  curY += headerH + gap;

  // 1. Action Required Banner Tile (Top Full-Width)
  const al = alertInfo();
  card(margin, curY, usableW, bannerH, al.bg, al.border);
  bar(margin + 1, curY + 5, 5, bannerH - 10, al.accent);
  txt(margin + 14, curY + 4, 140, 18, al.badge, 9.5, al.fg, true, SlidesApp.ParagraphAlignment.START);
  txt(margin + 158, curY + 4, usableW - 170, 18, al.title, 11, al.fg, true, SlidesApp.ParagraphAlignment.START);
  txt(margin + 14, curY + 23, usableW - 26, 20, al.body, 9.2, al.bodyColor, false, SlidesApp.ParagraphAlignment.START);
  curY += bannerH + gap;

  // 2. Left: 2x2 KPIs (Income, Expense, Net, Transactions) | Right: Income vs Spent Trend Graph
  const leftHeroW = Math.round(usableW * 0.50);
  const rightHeroW = usableW - leftHeroW - gap;
  const kpiW = Math.floor((leftHeroW - gap) / 2);
  const kpiH = Math.floor((heroRowH - gap) / 2);
  const kpis = [
    {icon:'↗', label:'INCOME', val:summary.count?moneyText(summary.income):'—', accent:'#047857', bg:'#f0fdf4', border:'#bbf7d0', sub:'Recorded inflows'},
    {icon:'↘', label:'EXPENSES', val:summary.count?moneyText(summary.expense):'—', accent:'#b91c1c', bg:'#fef2f2', border:'#fecaca', sub:'Recorded outflows'},
    {icon:'◈', label:'NET CASH FLOW', val:summary.count?moneyText(summary.net):'—', accent:summary.net>=0?'#047857':'#b91c1c', bg:'#fffdf9', border:'#d6cfc2', sub:summary.net>=0?'Surplus':'Deficit'},
    {icon:'🧾', label:'TRANSACTIONS', val:String(summary.count||0), accent:'#b45309', bg:'#fffbeb', border:'#fde68a', sub:summary.count&&summary.expense?'Avg spend '+moneyText(summary.expense/summary.count):'Recorded entries'}
  ];
  kpis.forEach((k, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const kx = margin + col * (kpiW + gap);
    const ky = curY + row * (kpiH + gap);
    card(kx, ky, kpiW, kpiH, k.bg, k.border);
    bar(kx + 1, ky + 7, 3.5, kpiH - 14, k.accent);
    txt(kx + 9, ky + 4, kpiW - 14, 15, k.icon + ' ' + k.label, fs(8.5), '#57534e', true, SlidesApp.ParagraphAlignment.START);
    txt(kx + 9, ky + 19, kpiW - 14, Math.max(20, kpiH - 36), k.val, fs(14), k.accent, true, SlidesApp.ParagraphAlignment.START);
    txt(kx + 9, ky + kpiH - 17, kpiW - 14, 14, k.sub, fs(8), '#57534e', false, SlidesApp.ParagraphAlignment.START);
  });

  const chartX = margin + leftHeroW + gap;
  card(chartX, curY, rightHeroW, heroRowH, '#fffdf9', '#d6cfc2');
  bar(chartX + 1, curY + 1, rightHeroW - 2, panelHdrH, '#f5efe6');
  txt(chartX + 9, curY + 2, rightHeroW - 110, panelHdrH - 4, '📈 INCOME VS SPENT', fs(9.5), '#292524', true, SlidesApp.ParagraphAlignment.START);
  bar(chartX + rightHeroW - 102, curY + 10, 7, 7, '#059669');
  txt(chartX + rightHeroW - 93, curY + 3, 42, panelHdrH - 6, 'Inc', fs(8.2), '#047857', true, SlidesApp.ParagraphAlignment.START);
  bar(chartX + rightHeroW - 50, curY + 10, 7, 7, '#dc2626');
  txt(chartX + rightHeroW - 41, curY + 3, 38, panelHdrH - 6, 'Exp', fs(8.2), '#b91c1c', true, SlidesApp.ParagraphAlignment.START);
  if (!trendRows.length) {
    txt(chartX + 10, curY + panelHdrH + 14, rightHeroW - 20, 26, 'No trend data available.', fs(9), '#78716c', false, SlidesApp.ParagraphAlignment.CENTER);
  } else {
    const plotX = chartX + 12, plotW = rightHeroW - 24;
    const baseY = curY + heroRowH - 22;
    const maxBarH = Math.max(24, heroRowH - panelHdrH - 40);
    const maxVal = Math.max(1, ...trendRows.reduce((acc, r) => { acc.push(Number(r.income) || 0, Number(r.expense) || 0); return acc; }, []));
    bar(plotX, baseY - maxBarH, plotW, 0.5, '#e7e0d5');
    bar(plotX, baseY - Math.round(maxBarH / 2), plotW, 0.5, '#e7e0d5');
    bar(plotX, baseY, plotW, 1, '#a8a29e');
    const n = trendRows.length, slotW = plotW / n;
    const barW = Math.min(20, Math.max(8, Math.floor((slotW - 12) / 2)));
    trendRows.forEach((r, i) => {
      const inc = Math.max(0, Number(r.income) || 0), exp = Math.max(0, Number(r.expense) || 0);
      const cx = plotX + i * slotW + slotW / 2;
      const ih = inc > 0 ? Math.max(3, Math.round((inc / maxVal) * maxBarH)) : 1;
      const eh = exp > 0 ? Math.max(3, Math.round((exp / maxVal) * maxBarH)) : 1;
      bar(cx - barW - 1.5, baseY - ih, barW, ih, inc > 0 ? '#059669' : '#e7e0d5');
      bar(cx + 1.5, baseY - eh, barW, eh, exp > 0 ? '#dc2626' : '#e7e0d5');
      if (inc > 0) txt(cx - barW - 10, Math.max(curY + panelHdrH + 2, baseY - ih - 14), barW + 18, 13, shortNum(inc), fs(7.5), '#047857', true, SlidesApp.ParagraphAlignment.CENTER);
      if (exp > 0) txt(cx - 5, Math.max(curY + panelHdrH + 2, baseY - eh - 14), barW + 18, 13, shortNum(exp), fs(7.5), '#b91c1c', true, SlidesApp.ParagraphAlignment.CENTER);
      txt(plotX + i * slotW, baseY + 2, slotW, 17, shortLabel(r.label), fs(8), '#44403c', true, SlidesApp.ParagraphAlignment.CENTER);
    });
  }
  curY += heroRowH + gap;

  // 3. Account-Wise Balance (ALL accounts with icons in a 3-column grid)
  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0);
  const accPanelH = panelHdrH + accRows * accRowH + 10;
  card(margin, curY, usableW, accPanelH, '#fffdf9', '#cbdfd9');
  bar(margin + 1, curY + 1, usableW - 2, panelHdrH, '#eef6f4');
  txt(margin + 10, curY + 2, 310, panelHdrH - 4, '🏦 ACCOUNT BALANCES (' + accounts.length + ' ACCOUNTS)', fs(9.8), '#0f766e', true, SlidesApp.ParagraphAlignment.START);
  txt(margin + usableW - 240, curY + 2, 230, panelHdrH - 4, '💰 Total: ' + moneyText(totalBalance), fs(10.2), '#0f766e', true, SlidesApp.ParagraphAlignment.END);
  if (!accounts.length) {
    txt(margin + 10, curY + panelHdrH + 8, usableW - 20, 24, 'No account balances available.', fs(9.5), '#78716c', false, SlidesApp.ParagraphAlignment.START);
  } else {
    const colW = (usableW - 24) / accCols;
    accounts.forEach((a, i) => {
      const col = i % accCols, row = Math.floor(i / accCols);
      const x = margin + 8 + col * (colW + 4);
      const y = curY + panelHdrH + 5 + row * accRowH;
      const ic = accountIcon_(a.name);
      card(x, y, colW, accRowH - 3, '#faf7f2', '#e5dfd3');
      const nameW = Math.round(colW * 0.58);
      const valW = colW - nameW - 6;
      txt(x + 4, y + 1, nameW, accRowH - 5, ic[0] + ' ' + trimText(a.name || 'Account', 16), fs(9), '#292524', true, SlidesApp.ParagraphAlignment.START);
      txt(x + 4 + nameW, y + 1, valW, accRowH - 5, moneyText(a.balance), fs(9), Number(a.balance) < 0 ? '#b91c1c' : '#1c1917', true, SlidesApp.ParagraphAlignment.END);
    });
  }
  curY += accPanelH + gap;

  // 4. Spend Status for Categories (ALL categories with icons in a 2-column grid)
  const catPanelH = panelHdrH + catRows * catRowH + 10;
  card(margin, curY, usableW, catPanelH, '#fffdf9', '#e6d8b5');
  bar(margin + 1, curY + 1, usableW - 2, panelHdrH, '#fbf5e6');
  txt(margin + 10, curY + 2, 310, panelHdrH - 4, '🎯 CATEGORY SPEND STATUS (' + budgets.length + ' CATEGORIES)', fs(9.8), '#92400e', true, SlidesApp.ParagraphAlignment.START);
  txt(margin + usableW - 230, curY + 2, 220, panelHdrH - 4, '🟢 On track · 🟠 Near · 🔴 Over', fs(8.5), '#57534e', false, SlidesApp.ParagraphAlignment.END);
  if (!budgets.length) {
    txt(margin + 10, curY + panelHdrH + 8, usableW - 20, 24, 'No category budget data available.', fs(9.5), '#78716c', false, SlidesApp.ParagraphAlignment.START);
  } else {
    const catColW = (usableW - 24) / catCols;
    budgets.forEach((b, i) => {
      const col = i % catCols, row = Math.floor(i / catCols);
      const x = margin + 8 + col * (catColW + 8);
      const y = curY + panelHdrH + 5 + row * catRowH;
      const ic = categoryIcon_(b.category);
      const target = Number(b.target) || 0, actual = Number(b.actual) || 0;
      const pct = target > 0 ? actual / target * 100 : null;
      const color = pct === null ? '#57534e' : (b.positive ? (pct >= 100 ? '#059669' : '#d97706') : (pct > 100 ? '#dc2626' : pct >= 80 ? '#d97706' : '#059669'));
      const leftW = Math.round(catColW * 0.50);
      const rightW = catColW - leftW - 4;
      const labelH = Math.max(14, catRowH - 11);
      txt(x + 2, y, leftW, labelH, ic[0] + ' ' + trimText(b.category || 'Uncategorised', 18), fs(9), '#1c1917', true, SlidesApp.ParagraphAlignment.START);
      txt(x + 2 + leftW, y, rightW, labelH, (pct === null ? moneyText(actual) : Math.round(pct) + '% (' + shortNum(actual) + '/' + shortNum(target) + ')'), fs(8.6), color, true, SlidesApp.ParagraphAlignment.END);
      const barY = y + labelH + 1;
      bar(x + 2, barY, catColW - 4, 5, '#e7e0d5');
      if (pct !== null && pct > 0) { bar(x + 2, barY, Math.max(5, (catColW - 4) * Math.min(1, pct / 100)), 5, color); }
    });
  }
  curY += catPanelH + gap;

  // 5. Deep Dive Analysis: Trends, Insights & Top 5 Subcategories
  const totalExp = Number(summary.expense) || topCats.reduce((s, e) => s + Number(e[1]), 0);
  const top3Sum = topCats.reduce((s, e) => s + Number(e[1]), 0);
  const top3Share = totalExp > 0 ? Math.round(top3Sum / totalExp * 100) : 0;
  card(margin, curY, usableW, deepDiveH, '#fffdf9', '#d8d0e8');
  bar(margin + 1, curY + 1, usableW - 2, panelHdrH, '#f3effa');
  txt(margin + 10, curY + 2, 340, panelHdrH - 4, '🔎 DEEP DIVE · SPEND DRIVERS & TRENDS', fs(9.8), '#5b21b6', true, SlidesApp.ParagraphAlignment.START);
  txt(margin + usableW - 270, curY + 2, 260, panelHdrH - 4, topCats.length ? 'Top 3 drive ' + top3Share + '% of period spend' : '', fs(8.5), '#6d28d9', true, SlidesApp.ParagraphAlignment.END);
  if (!topCats.length) {
    txt(margin + 12, curY + panelHdrH + 12, usableW - 24, 28, 'No expense transactions matched this reporting period.', fs(9.5), '#78716c', false, SlidesApp.ParagraphAlignment.START);
  } else {
    const barPalette = ['#0284c7', '#ea580c', '#7c3aed'];
    const bgPalette = ['#f8fbfd', '#fffaf5', '#faf8ff'];
    const borderPalette = ['#bae6fd', '#fed7aa', '#ddd6fe'];
    const ddColW = (usableW - 24) / 3;
    topCats.forEach((entry, i) => {
      const cat = entry[0], amt = Number(entry[1]) || 0, key = String(cat).trim().toLowerCase();
      const ic = categoryIcon_(cat);
      const share = totalExp > 0 ? Math.round(amt / totalExp * 100) : 0;
      const priorAmt = Number(((previous && previous.categories) || {})[cat]) || 0;
      const deltaPct = priorAmt > 0 ? Math.round((amt - priorAmt) / priorAmt * 100) : null;
      const trendLabel = deltaPct === null ? (previous ? 'New driver' : share + '% of spend') : (deltaPct > 0 ? '↑ ' + deltaPct + '% vs prior' : deltaPct < 0 ? '↓ ' + Math.abs(deltaPct) + '% vs prior' : 'Flat vs prior');
      const trendColor = deltaPct === null ? '#57534e' : (deltaPct > 5 ? '#dc2626' : deltaPct < -5 ? '#059669' : '#57534e');

      const subs = Object.entries(
        findCategoryBucket(subcategoryData, cat)
      )
        .filter(entry => Number(entry[1]) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]));

      const catComments = findCategoryBucket(subcategoryCommentData, cat);
      const matchedBudget = budgets.find(b => String(b.category || '').trim().toLowerCase() === key);
      let insightText = '';
      if (subs.length) {
        const topSubShare = amt > 0 ? Math.round(Number(subs[0][1]) / amt * 100) : 0;
        insightText = topSubShare >= 50
          ? '💡 Concentrated: ' + trimText(subs[0][0], 14) + ' is ' + topSubShare + '% of spend'
          : '💡 Spread across ' + subs.length + ' items; top: ' + trimText(subs[0][0], 12);
      } else if (matchedBudget && Number(matchedBudget.target) > 0 && Number(matchedBudget.actual) > Number(matchedBudget.target)) {
        insightText = '⚠️ Over plan by ' + moneyText(Number(matchedBudget.actual) - Number(matchedBudget.target));
      } else if (deltaPct !== null && deltaPct > 15) {
        insightText = '📈 Up ' + deltaPct + '% vs prior — check recurring items';
      } else {
        insightText = '💡 Accounts for ' + share + '% of total period spend';
      }

      const cx = margin + 8 + i * (ddColW + 4);
      const cy = curY + panelHdrH + 5;
      const boxH = deepDiveH - panelHdrH - 10;
      card(cx, cy, ddColW, boxH, bgPalette[i], borderPalette[i]);
      bar(cx + 1, cy + 4, ddColW - 2, 2.5, barPalette[i]);
      txt(cx + 6, cy + 7, ddColW - 12, 16, ic[0] + ' ' + trimText((i + 1) + '. ' + cat, 18), fs(9.5), barPalette[i], true, SlidesApp.ParagraphAlignment.START);
      txt(cx + 6, cy + 23, ddColW * 0.52, 17, moneyText(amt), fs(10.5), '#1c1917', true, SlidesApp.ParagraphAlignment.START);
      txt(cx + 6 + ddColW * 0.52, cy + 23, ddColW * 0.48 - 12, 17, trendLabel, fs(8.2), trendColor, true, SlidesApp.ParagraphAlignment.END);
      bar(cx + 6, cy + 42, ddColW - 12, 4, '#e7e0d5');
      if (share > 0) bar(cx + 6, cy + 42, Math.max(5, (ddColW - 12) * Math.min(1, share / 100)), 4, barPalette[i]);
      txt(cx + 6, cy + 47, ddColW - 12, 16, insightText, fs(8), '#44403c', false, SlidesApp.ParagraphAlignment.START);

      if (!subs.length) {
        txt(cx + 6, cy + ddHeadH, ddColW - 12, 24, 'No subcategory breakdown in snapshot.', fs(8.4), '#78716c', false, SlidesApp.ParagraphAlignment.START);
      } else {
        subs.forEach((sub, si) => {
          const sy = cy + ddHeadH + si * subRowH;
          const subAmount = Number(sub[1]) || 0;
          const subShare = amt > 0
            ? Math.round((subAmount / amt) * 100)
            : 0;

          const subCmtList = Object.entries(catComments[sub[0]] || {})
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 2)
            .map(x => x[0]);

          // Subcategory row background
          bar(cx + 4, sy, ddColW - 8, subRowH - 2, '#f3eee6');

          // Subcategory name
          txt(
            cx + 6,
            sy + 1,
            ddColW * 0.52,
            13,
            (si + 1) + '. ' + trimText(sub[0], 15),
            fs(8.2),
            '#292524',
            true,
            SlidesApp.ParagraphAlignment.START
          );

          // Actual amount and percentage of parent category
          txt(
            cx + ddColW * 0.52,
            sy + 1,
            ddColW * 0.46 - 12,
            13,
            moneyText(subAmount) + ' (' + subShare + '%)',
            fs(8.2),
            '#1c1917',
            true,
            SlidesApp.ParagraphAlignment.END
          );

          // Surface real transaction comments/notes for each subcategory.
          txt(
            cx + 8,
            sy + 15,
            ddColW - 16,
            Math.max(9, subRowH - 16),
            subCmtList.length ? '↳ ' + trimText(subCmtList.join(' · '), 62) : '↳ No comment / note recorded',
            fs(6.7),
            '#78716c',
            false,
            SlidesApp.ParagraphAlignment.START
          );
        });
      }
    });
  }
  curY += deepDiveH + gap;

  // 6. Key Takeaways
  card(margin, curY, usableW, takeawayH, '#fffdf9', '#c6dfd5');
  bar(margin + 1, curY + 1, usableW - 2, panelHdrH, '#edf7f2');
  txt(margin + 10, curY + 2, 260, panelHdrH - 4, '💡 KEY TAKEAWAYS', fs(9.8), '#065f46', true, SlidesApp.ParagraphAlignment.START);
  if (!takeaways.length) {
    txt(margin + 12, curY + panelHdrH + 8, usableW - 24, 24, 'No additional takeaways from the available records.', fs(9.5), '#78716c', false, SlidesApp.ParagraphAlignment.START);
  } else {
    takeaways.forEach((item, i) => {
      const ty = curY + panelHdrH + 5 + i * tkRowH;
      if (i % 2 === 1) bar(margin + 6, ty, usableW - 12, tkRowH - 2, '#f7f3eb');
      const box = slide.insertTextBox('▸ ' + trimText(item, 115), margin + 10, ty + 1, usableW - 20, tkRowH - 3);
      box.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
      const st = box.getText().getTextStyle();
      st.setFontFamily('Arial');
      st.setFontSize(fs(9.2));
      st.setForegroundColor('#292524');
    });
  }
  curY += takeawayH + 6;

  // Footer
  txt(margin, Math.min(pageH - footerH - 2, curY), usableW, footerH, 'Transfers excluded from income & spent · Account balances reflect latest FinTrack snapshot · Not bank-reconciled', fs(8), '#57534e', false, SlidesApp.ParagraphAlignment.CENTER);

  try {
    pres.saveAndClose();
    const endpoint='https://slides.googleapis.com/v1/presentations/'+encodeURIComponent(presId)+'/pages/'+encodeURIComponent(slide.getObjectId())+'/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE';
    const meta=UrlFetchApp.fetch(endpoint,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if(meta.getResponseCode()<200||meta.getResponseCode()>=300) throw new Error('Slides thumbnail API failed ('+meta.getResponseCode()+'): '+meta.getContentText().slice(0,300));
    const info=JSON.parse(meta.getContentText());
    if(!info.contentUrl) throw new Error('Slides thumbnail response did not include contentUrl.');
    const imageResponse=UrlFetchApp.fetch(info.contentUrl,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if(imageResponse.getResponseCode()<200||imageResponse.getResponseCode()>=300) throw new Error('Dashboard PNG download failed ('+imageResponse.getResponseCode()+').');
    const key='fintrackDashboard1';
    const inlineImages={};
    inlineImages[key]=imageResponse.getBlob().setName(key+'.png').setContentType('image/png');
    const textSummary=model.title+' · '+model.rangeLabel+'. Income '+moneyText(summary.income)+', expenses '+moneyText(summary.expense)+', net cash flow '+moneyText(summary.net)+'. '+(summary.count?'See the dashboard image below.':'No transaction records matched this window; totals are not presented as confirmed zero values.');
    return {inlineImages:inlineImages,keys:[key],textSummary:textSummary};
  } finally {
    try { DriveApp.getFileById(presId).setTrashed(true); } catch(cleanErr) { Logger.log('Temporary dashboard presentation cleanup warning: '+cleanErr); }
  }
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

function summarizePeriod_(snapshot, start, end) {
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
  Logger.log('FinTrack report aggregation: history=' + out.historyDiagnostics.total +
    '; dated=' + out.historyDiagnostics.dated + '; matched=' + out.historyDiagnostics.matched +
    '; latest=' + out.historyDiagnostics.latest + '; categories=' + Object.keys(out.categories).length +
    '; subcategoryGroups=' + Object.values(out.subcategories).reduce((n,x)=>n+Object.keys(x).length,0));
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
  Logger.log('FINTRACK_IMAGE_DASHBOARD_V126_0 installed. Daily=' + !!daily.enabled + '; weekly=' + !!(multi.schedules && multi.schedules.weekly && multi.schedules.weekly.enabled) + '; biweekly=' + !!(multi.schedules && multi.schedules.biweekly && multi.schedules.biweekly.enabled) + '; monthly=' + !!(multi.schedules && multi.schedules.monthly && multi.schedules.monthly.enabled));
  return 'FinTrack V125.7 report triggers rebuilt from existing saved settings.';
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
function metricCell_(label, value) {
  return '<td style="width:25%;padding:12px;background:#f8fafc;border:1px solid #e2e8f0">' +
    '<div style="font-size:11px;color:#64748b">' + html_(label) + '</div>' +
    '<b style="display:block;font-size:17px;margin-top:6px">' + html_(value) + '</b></td>';
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}