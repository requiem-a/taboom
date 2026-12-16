import {browserName,restoreWindows} from './capture.js';
import * as db from './store.js';
import * as link from './bridge.js';
import {box,el,help,field,input,button,heading,section,check,row,hint,modal,dlg,closeBtn,count,date,toast,empty,span,avatar} from './ui.js';
import {configureModel} from './reading.js';

export const hub={me:null,dir:null,others:[],local:[],inbox:[],problem:'',helper:false};
export const allBatches=()=>[...hub.local,...hub.others.flatMap(p=>p.batches)].sort((a,b)=>b.createdAt-a.createdAt);
export const profiles=()=>[hub.me,...hub.others];
export const source=b=>profiles().find(p=>p.id===b.profileId&&p.browser===b.browser);
export const label=p=>p.browser+' · '+p.name;
export const sourceName=b=>label(source(b)||{browser:b.browser,name:b.profileName});
export const isMine=b=>hub.me.id===b.profileId&&hub.me.browser===b.browser;

async function requireDirectory(dir) {
  if(!dir) throw new Error('请先连接本地目录');
  if(await dir.queryPermission({mode:'readwrite'})!=='granted')throw new Error('共享目录需要重新授权');
}
export async function loadHub(push=false) {
  const browser=browserName();
  const [profile,directory,dir,helper,local]=await Promise.all([db.initProfile(browser),db.getSetting('directory'),db.getSetting('folder'),db.getSetting('helper'),db.listBatches()]);
  const me={...profile,browser,directory:directory||''};
  const state={me,dir,helper:!!helper,local,others:[],inbox:[],problem:''};
  if(dir) {
    try {
      await requireDirectory(dir);
      if(push)await navigator.locks.request('publish',async()=>link.publish(dir,me,await db.listBatches()));
      [state.others,state.inbox]=await Promise.all([link.peers(dir,me.id),link.requests(dir,me.id)]);
    } catch(e){state.problem='共享目录暂不可用。'+e.message+'。本地记录仍可使用。';}
  }
  Object.assign(hub,state);
}

async function restoreLocal(windows) {
  if(!count(windows))throw new Error('来源记录已失效，请刷新归档');
  if(windows.length===1 && windows[0].tabs.length===1){
    const url=new URL(windows[0].tabs[0].url);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password) throw new Error('不支持此网址');
    await chrome.tabs.create({url:url.href,active:true,pinned:windows[0].tabs[0].pinned});
    return 1;
  }
  return restoreWindows(windows);
}
function preview(wins) {
  return box('preview',...wins.map((win,i)=>el('details','',el('summary','window-label','窗口 '+(i+1)+' · '+win.tabs.length+' 个标签'),...win.tabs.map(t=>box('tab-main',box('title',t.title),box('url',t.url))))));
}
function askLocal(windows,action) {
  modal('恢复到 '+label(hub.me),[help('将在当前 Profile 打开 '+count(windows)+' 个标签。恢复整批会保留重复页和窗口顺序。'),preview(windows)],[closeBtn(),button('确认恢复',action,'primary','restore')]);
}
export async function openOriginal(batch,win,tab) {
  const p=source(batch);
  if(!p)throw new Error('找不到原 Profile，请先连接对应的共享目录');
  const selection={batchId:batch.id,...(win?{winId:win.id}:{}),...(tab?{tabId:tab.id}:{})};
  if(isMine(batch)){
    const action=async()=>{
      const original=(await db.listBatches()).find(b=>b.id===batch.id&&isMine(b));
      if(!original)throw new Error('本地原记录已删除');
      const windows=original.windows.filter(w=>!win||win.id===w.id).map(w=>({...w,tabs:w.tabs.filter(t=>!tab||t.id===tab.id)})).filter(w=>w.tabs.length);
      const n=await restoreLocal(windows);
      dlg.close();toast('已在 '+label(hub.me)+' 打开 '+n+' 个标签');
    };
    if(tab)return action();
    return askLocal(win?[win]:batch.windows,action);
  }
  const target=label(p);
  const launch=hub.helper&&p.directory;
  modal('用原 Profile 打开',[
    box('destination',avatar(p.name),box('',el('strong','',target),box('help',p.directory||'手动打开此 Profile'))),
    help(tab?tab.title:((win?win.tabs.length:count(batch.windows))+' 个标签 · '+date(batch.createdAt))),
    hint('将在本地共享目录创建恢复请求，24 小时内有效。请在目标 Profile 的「恢复请求」中核对并打开。'),
    help(launch?'助手将尝试启动目标 Profile 的 TabOOM 面板。':'当前页面不会打开目标网址。若想自动唤起目标 Profile，可在设置里启用 Windows 助手。')
  ],[closeBtn(),button(launch?'发送并唤起':'发送恢复请求',async()=>{
    await requireDirectory(hub.dir);
    await link.sendRequest(hub.dir,hub.me,p,selection);
    let message='';
    if(launch){
      try {
        const answer=await chrome.runtime.sendNativeMessage('com.tabloom.launcher',{browser:p.browser,directory:p.directory});
        message=answer?.ok?'已请求启动 '+target+'。':(answer?.error||'助手未响应。');
      }catch{message='无法连接助手。';}
    }
    modal('请求已发送',[box('result',message+'请在 '+target+' 的 TabOOM 面板中选择「恢复请求」，核对页面后确认。'),help('如果面板已经打开，点一下刷新即可。')],[closeBtn('知道了')]);
  },'primary','arrow')]);
}

export function inboxView(refresh) {
  const root=box('',heading('INBOX','恢复请求','仅显示发往 '+label(hub.me)+' 的请求。每条请求保留 24 小时。'));
  if(!hub.inbox.length)root.append(empty('暂无恢复请求',hub.dir?'从其他 Profile 发送后，在这里刷新即可查看。':'在设置里为需要互通的 Profile 选择同一个本地目录。'));
  for(const req of hub.inbox){
    const resolve=local=>link.selectOriginal(req,hub.me.id,local.filter(isMine));
    const wins=resolve(hub.local);
    const remove=async()=>{await link.dismiss(hub.dir,req);await refresh();};
    const open=async()=>{
      const fresh=(await link.requests(hub.dir,hub.me.id)).find(item=>JSON.stringify(item)===JSON.stringify(req));
      if(!fresh)throw new Error('请求已失效，请刷新');
      const n=await restoreLocal(resolve(await db.listBatches()));
      dlg.close();await remove();toast('已恢复 '+n+' 个标签');
    };
    root.append(box('panel',box('spread',el('strong','',req.fromName+' · '+date(req.createdAt)),span('pill',wins.length?count(wins)+' 个标签':'记录已失效')),
      wins.length?box('inbox-preview',...wins.flatMap(w=>w.tabs).slice(0,3).map(t=>box('tab-main',box('title',t.title),box('url',t.url)))):help('找不到这个 Profile 的原始归档。'),
      row(button('忽略',remove),wins.length?button('核对并恢复',()=>askLocal(wins,open),'primary','restore'):'')
    ));
  }
  return root;
}
async function exportLocal() {
  const records=[...hub.local];
  const parts=['{"format":"tabloom-1","batches":['];
  for(const b of records) {
    const saved=await db.getBatch(b.id);
    if(saved) {
      if(parts.length>1)parts.push(',');
      parts.push(new Blob([JSON.stringify(saved)]));
    }
  }
  parts.push(']}');
  const linkEl=el('a');
  linkEl.href=URL.createObjectURL(new Blob(parts,{type:'application/json'}));
  linkEl.download='tabloom-'+hub.me.id.slice(0,8)+'-'+new Date().toISOString().slice(0,10)+'.json';
  linkEl.click(); setTimeout(()=>URL.revokeObjectURL(linkEl.href),30000);
}

export function settingsView(refresh){
  const {me,dir,helper}=hub;
  const name=input(me.name);name.maxLength=48;
  const path=input(me.directory,'例如 Profile 2，可留空');
  const save=async()=>{
    const val=path.value.trim();
    if(val&&!/^(Default|Profile [1-9]\d{0,8})$/.test(val))throw new Error('请填写 Default 或 Profile 2 这样的目录名');
    await db.renameProfile(name.value);
    await db.setSetting('directory',val);await refresh(true);toast('Profile 设置已保存');
  };
  const connect=async()=>{
    const folder=await window.showDirectoryPicker({mode:'readwrite',id:'tabloom'});
    await link.publish(folder,me,await db.listBatches());
    await db.setSetting('folder',folder);
    await refresh();toast('已连接共享目录');
  };
  const unlink=async()=>{
    let removed=true;
    try{await link.unpublish(dir,me.id);}catch{removed=false;}
    await db.setSetting('folder',null);await refresh();
    toast(removed?'已断开，保留本地归档':'已断开，原目录中的索引文件需要手动移除');
  };
  const renew=async()=>{
    if(await dir.requestPermission({mode:'readwrite'})!=='granted')throw new Error('未获得共享目录权限');
    await refresh(true);
  };
  const toggle=async()=>{
    if(!helper && !(await chrome.permissions.request({permissions:['nativeMessaging']})))throw new Error('未获得本机消息权限');
    if(helper)await chrome.permissions.remove({permissions:['nativeMessaging']});
    await db.setSetting('helper',!helper);await refresh();
  };
  return box('settings',heading('PREFERENCES','设置','每个浏览器 Profile 单独设置。'),
    box('panel',section('当前 Profile',span('pill',me.browser+' · '+me.id.slice(0,6))),field('显示名称',name,'例如「工作」「个人」。同名 Profile 按不同 ID 区分。'),
      field('启动目录名 · 可选',path,'仅供 Windows 助手使用。在 '+(me.browser==='Edge'?'edge':'chrome')+'://version 查看个人资料路径，填最后一级目录名。'),
      button('保存设置',save,'primary')),
    box('panel',section('多 Profile 汇总'),help('在参与的 Chrome 和 Edge Profile 中，分别选择同一个专用本地文件夹。各自保存标签，在一个面板里查找。'),
      hint('目录会写入所有本地批次的明文标题、完整网址、窗口位置与来源信息。目录中的其他使用者也能看到它们。正文、摘要和模型设置仅留在当前 Profile。'),
      dir?box('',help('当前目录　'+dir.name),row(button('重新授权并更新',renew),button('断开并移除本机索引',unlink,'danger'))):
      button('连接共享目录',connect,'','folder')),
    box('panel',section('Windows 启动助手',span('pill',helper?'已启用':'可选')),help('先按交付包中的 helper/README.md 安装本机助手，在各目标 Profile 中填写启动目录名。启用后，跨 Profile 发出请求时，助手会尝试唤起原浏览器的 TabOOM 面板。'),
      button(helper?'停用助手':'启用助手',toggle)),
    box('panel',section('正文与 AI'),help('正文提取在本地进行。点击生成 AI 摘要时，才会把选定网页的正文发往指定模型。'),row(button('配置模型',configureModel,'','sparkle'),
      button('撤销网站访问权限',async()=>{await chrome.permissions.remove({origins:['http://*/*','https://*/*']});toast('已撤销，下次需要时会重新申请');}))),
    box('panel',section('导出归档'),help('只导出当前 Profile 的完整 JSON，包含网址、已存正文和摘要。请妥善保管，卸载扩展前建议先导出。'),button('导出当前 Profile',exportLocal,'','download'))
  );
}
