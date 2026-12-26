import {agentStatus,clearAgent,connectAgent,enrollAgent,pollOnce,redeemPairing,reportWindows} from './backend-agent.js';
import {openDashboard} from './dashboard.js';

const ALARM='tabloom-backend';
async function reconcileAgent(){
  const {enabled}=await agentStatus();
  if(enabled){
    if(!await chrome.alarms.get(ALARM))await chrome.alarms.create(ALARM,{periodInMinutes:0.5});
  }
  else await chrome.alarms.clear(ALARM);
  return enabled;
}
const poll=()=>pollOnce().catch(()=>{});
const DASHBOARD_ORIGINS=new Set(['http://localhost:5173','http://127.0.0.1:5173']);
function fromDashboard(sender){
  if(sender?.id!==chrome.runtime.id||!sender.tab||sender.frameId!==0)return false;
  try{
    const origin=new URL(sender.url).origin;
    return DASHBOARD_ORIGINS.has(origin)&&new URL(sender.tab.pendingUrl||sender.tab.url).origin===origin;
  }catch{return false;}
}
function validLoopbackAddress(value){
  try{
    const url=new URL(value);
    return url.protocol==='http:'&&url.hostname==='127.0.0.1'&&Boolean(url.port)
      &&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash;
  }catch{return false;}
}
async function localConsoleAvailable(){
  const probes=['http://localhost:5173/','http://127.0.0.1:5173/'].map(async url=>{
    try{
      const response=await fetch(url,{
        credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(650)
      });
      return response.ok;
    }catch{return false;}
  });
  return (await Promise.all(probes)).some(Boolean);
}
// Coalesce bursts (including restore) and serialize reports so an older one
// can never replace the newest window list.
let scheduled = false, reporting = false;
let pendingWindowIds = new Set(), pendingRemovedIds = new Set();
function scheduleWindows(windowIds, removedWindowId) {
  if (Number.isSafeInteger(windowIds)) pendingWindowIds.add(windowIds);
  else pendingWindowIds.add(-1);
  if (Number.isSafeInteger(removedWindowId)) pendingRemovedIds.add(removedWindowId);
  if (scheduled || reporting) return;
  scheduled = true;
  setTimeout(async () => {
    scheduled = false;
    reporting = true;
    const touched = [...pendingWindowIds];
    const removed = [...pendingRemovedIds];
    pendingWindowIds.clear();
    pendingRemovedIds.clear();
    let changed = false;
    try {
      changed = await reportWindows({
        ...(touched.includes(-1) ? {} : { windowIds: touched }),
        removedWindowIds: removed
      });
    } catch {
      for (const id of touched) pendingWindowIds.add(id);
      for (const id of removed) pendingRemovedIds.add(id);
    }
    reporting = false;
    if (changed) await notifyDashboardWindows();
    if (pendingWindowIds.size || pendingRemovedIds.size) scheduleWindows();
  }, 100);
}

async function notifyDashboardWindows() {
  try {
    const urls = [...DASHBOARD_ORIGINS].map(origin => origin + '/*');
    const tabs = await chrome.tabs.query({ url: urls });
    await Promise.all(tabs.map(tab => tab.id === undefined ? Promise.resolve() :
      chrome.tabs.sendMessage(tab.id, { target: 'taboom.windows', type: 'changed' }).catch(() => {})));
  } catch { /* The 10 s console refresh remains the recovery path. */ }
}

async function notifyDashboardScan(profileId, summary) {
  try {
    const tabs = await chrome.tabs.query({ url: [...DASHBOARD_ORIGINS].map(origin => origin + '/*') });
    await Promise.all(tabs.map(tab => tab.id === undefined ? Promise.resolve() :
      chrome.tabs.sendMessage(tab.id, { target: 'taboom.duplicate', type: 'scan-result', profileId, summary }).catch(() => {})));
  } catch { /* The extension scan page still holds the local result. */ }
}

function validScanSummary(value) {
  return value && typeof value === 'object' &&
    ['totalTabs', 'analyzableTabs', 'uniqueUrls', 'distinctContent', 'suspectedGroups', 'protectedTabs', 'durationMs', 'scannedAt']
      .every(key => Number.isSafeInteger(value[key]) && value[key] >= 0) &&
    typeof value.ruleVersion === 'string' && value.ruleVersion.length <= 40;
}
for (const event of [
  chrome.windows.onCreated,
  chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.tabs.onMoved, chrome.tabs.onActivated,
  chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.tabs.onReplaced
]) event.addListener(tab => scheduleWindows(tab?.windowId));
chrome.windows.onRemoved.addListener(windowId => scheduleWindows(undefined, windowId));
chrome.windows.onFocusChanged.addListener(() => scheduleWindows(-1));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (['url', 'title', 'pinned', 'audible'].some(key => key in change)) scheduleWindows(tab?.windowId);
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM){poll();scheduleWindows();}});
// The console reports a freshly queued command; poll at once instead of waiting for the alarm.
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if (message?.target === 'taboom.duplicate' && message.action === 'scan-result') {
    let source;
    try { source = new URL(sender.url); } catch { respond(false); return; }
    const extension = new URL(chrome.runtime.getURL(''));
    if (sender.id !== chrome.runtime.id || source.origin !== extension.origin || source.pathname !== '/duplicates.html' ||
        typeof message.profileId !== 'string' || !validScanSummary(message.summary)) {
      respond(false); return;
    }
    agentStatus().then(status => {
      if (!status.enabled || status.profileId !== message.profileId) return false;
      const summary = {
        totalTabs: message.summary.totalTabs,
        analyzableTabs: message.summary.analyzableTabs,
        uniqueUrls: message.summary.uniqueUrls,
        distinctContent: message.summary.distinctContent,
        suspectedGroups: message.summary.suspectedGroups,
        protectedTabs: message.summary.protectedTabs,
        durationMs: message.summary.durationMs,
        ruleVersion: message.summary.ruleVersion,
        scannedAt: message.summary.scannedAt
      };
      return notifyDashboardScan(status.profileId, summary).then(() => true);
    }).then(respond, () => respond(false));
    return true;
  }
  if(message?.target!=='taboom.dashboard')return;
  if(!fromDashboard(sender))return;
  if(message.action==='open-duplicates' || message.action==='scan-duplicates'){
    // Web pages can open the review UI for this Profile only. No tab data,
    // selection, or instruction to close a tab crosses the dashboard bridge.
    agentStatus().then(async status=>{
      if(!status.enabled || status.profileId!==message.profileId)return false;
      await chrome.tabs.create({url:chrome.runtime.getURL('duplicates.html') + (message.action === 'scan-duplicates' ? '#scan' : '')});
      return true;
    }).then(respond,()=>respond(false));
    return true;
  }
  if(message.action==='extension-status'){
    agentStatus().then(({browser,profileId,name,enabled,baseUrl})=>
      respond({status:{browser,profileId,name,enabled,baseUrl}}),()=>respond({status:null}));
    return true;
  }
  if(message.action==='pair-current'){
    const valid=typeof message.requestId==='string'&&typeof message.profileId==='string'&&typeof message.ticket==='string'
      &&/^[-_A-Za-z0-9]{43}$/.test(message.ticket)&&validLoopbackAddress(message.baseUrl);
    if(!valid){respond({accepted:false,error:'无效的本机配对请求。'});return;}
    agentStatus().then(async status=>{
      if(status.profileId!==message.profileId)return {accepted:false,error:'当前浏览器 Profile 已变化，请刷新网页控制台后重试。'};
      if(status.enabled)return {accepted:false,error:'此资料已有连接设置，请在扩展选项检查服务地址。'};
      try{
        const connected=await redeemPairing({baseUrl:message.baseUrl,ticket:message.ticket});
        if(!connected.enabled||connected.profileId!==message.profileId)throw new Error('Profile mismatch');
        await chrome.storage.session.remove('tabloomPairing');
        await reconcileAgent();
        scheduleWindows(-1);
        return {accepted:true,connected:true};
      }catch(error){
        const code=typeof error?.code==='string'?error.code:'';
        return {accepted:false,error:code==='PROFILE_ALREADY_REGISTERED'
          ? '此 Profile 已登记。请保留原专属令牌，或从控制台明确轮换后再连接。'
          : code==='PAIRING_TICKET_EXPIRED'
            ? '连接请求已过期，请重新检测后再连接。'
            : code==='EXTENSION_REQUIRED'
              ? '本机服务未识别此扩展来源，请检查服务版本和扩展 ID。'
              : code==='PAIRING_NETWORK_ERROR'
                ? '本机服务暂时无法访问，请确认服务运行后重新检测。'
                : '自动连接未完成，请确认本机服务可用后重新检测。'};
      }
    }).then(respond,()=>respond({accepted:false,error:'扩展未能完成本机配对，请重新检测后重试。'}));
    return true;
  }
  if(message.action==='poll-now')poll();
  if(message.action==='windows-now')scheduleWindows(-1);
});
chrome.runtime.onStartup.addListener(()=>{scheduleWindows();reconcileAgent().then(enabled=>{if(enabled)poll();}).catch(()=>{});});
chrome.runtime.onInstalled.addListener(({reason})=>{
  scheduleWindows();
  reconcileAgent().then(enabled=>{
    if(enabled)return poll();
    if(reason==='install'||reason==='update')return localConsoleAvailable().then(available=>{
      if(available)return openDashboard({refreshBridge:true});
      if(reason==='install')return chrome.runtime.openOptionsPage();
    });
  }).catch(()=>{});
});
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&changes.backendAgent){scheduleWindows();reconcileAgent().then(poll).catch(()=>{});}
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.target!=='tabloom.backend')return;
  if(sender.id!==chrome.runtime.id||!sender.url?.startsWith(chrome.runtime.getURL(''))){
    respond({error:'Only extension pages can configure this agent'});return;
  }
  const actions={
    status:()=>agentStatus(),
    enroll:()=>enrollAgent(message.settings),
    connect:()=>connectAgent(message.settings),
    clear:()=>clearAgent(),
    poll:()=>pollOnce()
  };
  const action=actions[message.action];
  if(!action){respond({error:'Unsupported backend action'});return;}
  Promise.resolve().then(action).then(data=>respond({data}),error=>respond({
    error:{
      code:typeof error?.code==='string'?error.code:'BACKEND_ACTION_FAILED',
      message:typeof error?.message==='string'?error.message:'Backend action was not completed'
    }
  }));
  return true;
});
reconcileAgent().then(enabled=>{if(enabled)scheduleWindows();}).catch(()=>{});

chrome.action.onClicked.addListener(openDashboard);
