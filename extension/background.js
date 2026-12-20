import {agentStatus,clearAgent,connectAgent,enrollAgent,pollOnce} from './backend-agent.js';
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
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM)poll();});
// The console reports a freshly queued command; poll at once instead of waiting for the alarm.
chrome.runtime.onMessage.addListener((message,sender)=>{
  if(message?.target!=='taboom.dashboard'||message.action!=='poll-now')return;
  if(!fromDashboard(sender))return;
  poll();
});
chrome.runtime.onStartup.addListener(()=>reconcileAgent().then(poll).catch(()=>{}));
chrome.runtime.onInstalled.addListener(()=>reconcileAgent().catch(()=>{}));
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&changes.backendAgent)reconcileAgent().then(poll).catch(()=>{});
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
