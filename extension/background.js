import {agentStatus,clearAgent,enrollAgent,pollOnce} from './backend-agent.js';

const ALARM='tabloom-backend';
async function reconcileAgent(){
  if((await agentStatus()).enabled)await chrome.alarms.create(ALARM,{periodInMinutes:0.5});
  else await chrome.alarms.clear(ALARM);
}
const poll=()=>pollOnce().catch(()=>{});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM)poll();});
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
    clear:()=>clearAgent(),
    poll:()=>pollOnce()
  };
  const action=actions[message.action];
  if(!action){respond({error:'Unsupported backend action'});return;}
  Promise.resolve().then(action).then(data=>respond({data}),()=>respond({error:'Backend action was not completed'}));
  return true;
});
reconcileAgent().catch(()=>{});

// Temporary developer workbench. A replacement frontend can use the backend API.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('index.html');
  const current = (await chrome.tabs.query({})).find(t => !t.incognito && t.url?.split('#')[0] === url);
  if (current) {
    await chrome.windows.update(current.windowId, {focused:true});
    await chrome.tabs.update(current.id, {active:true});
    await chrome.tabs.sendMessage(current.id, {type:'refresh'}).catch(() => {});
  } else {
    await chrome.tabs.create({url});
  }
});
