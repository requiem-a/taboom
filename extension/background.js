import {agentStatus,clearAgent,connectAgent,enrollAgent,pollOnce,reportWindows} from './backend-agent.js';
import {openDashboard} from './dashboard.js';

const ALARM='tabloom-backend';
async function reconcileAgent(){
  if((await agentStatus()).enabled)await chrome.alarms.create(ALARM,{periodInMinutes:0.5});
  else await chrome.alarms.clear(ALARM);
}
const poll=()=>pollOnce().catch(()=>{});
const DASHBOARD_ORIGINS=new Set(['http://localhost:5173','http://127.0.0.1:5173']);
function fromDashboard(sender){
  if(sender?.id!==chrome.runtime.id||!sender.tab)return false;
  try{return DASHBOARD_ORIGINS.has(new URL(sender.tab.pendingUrl||sender.tab.url||'').origin);}catch{return false;}
}
// Coalesce bursts (including restore) and serialize reports so an older one
// can never replace the newest window list.
let scheduled = false, reporting = false, dirty = false;
function scheduleWindows() {
  dirty = true;
  if (scheduled || reporting) return;
  scheduled = true;
  setTimeout(async () => {
    scheduled = false;
    reporting = true;
    dirty = false;
    try { await reportWindows(); } catch { /* Next event or alarm retries. */ }
    reporting = false;
    if (dirty) scheduleWindows();
  }, 400);
}
for (const event of [
  chrome.windows.onCreated, chrome.windows.onRemoved, chrome.windows.onFocusChanged, chrome.windows.onBoundsChanged,
  chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.tabs.onMoved, chrome.tabs.onActivated,
  chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.tabs.onReplaced
]) event.addListener(scheduleWindows);
chrome.tabs.onUpdated.addListener((_, change) => {
  if (['url', 'title', 'pinned', 'audible'].some(key => key in change)) scheduleWindows();
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM){poll();scheduleWindows();}});
// The console reports a freshly queued command; poll at once instead of waiting for the alarm.
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.target!=='taboom.dashboard')return;
  if(!fromDashboard(sender))return;
  if(message.action==='open-duplicates'){
    // Web pages can open the review UI for this Profile only. No tab data,
    // selection, or instruction to close a tab crosses the dashboard bridge.
    agentStatus().then(async status=>{
      if(!status.enabled || status.profileId!==message.profileId)return false;
      await chrome.tabs.create({url:chrome.runtime.getURL('duplicates.html')});
      return true;
    }).then(respond,()=>respond(false));
    return true;
  }
  if(message.action==='poll-now')poll();
  if(message.action==='windows-now')scheduleWindows();
});
chrome.runtime.onStartup.addListener(()=>{scheduleWindows();reconcileAgent().then(poll).catch(()=>{});});
chrome.runtime.onInstalled.addListener(()=>{scheduleWindows();reconcileAgent().catch(()=>{});});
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
reconcileAgent().catch(()=>{});

chrome.action.onClicked.addListener(openDashboard);
