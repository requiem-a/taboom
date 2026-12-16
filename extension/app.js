import { $,box,el,span,row,button,icon,avatar,toast,warning,help,hint,heading,section,date,count,empty,modal,dlg,closeBtn } from './ui.js';
import { hub,loadHub,allBatches,profiles,isMine,sourceName,label,openOriginal,settingsView,inboxView } from './workspace.js';
import { listWindows } from './capture.js';
import { getBatch,deleteBatch } from './store.js';
import { buildLibrary,siteKey,pageKey } from './library.js';
import { collect } from './collect.js';
import { readPage } from './reading.js';

const view=$('#view'), search=$('#search');
const routes={home:'工作台',archive:'归档记录',list:'全部网页',sites:'常用网站',inbox:'恢复请求',settings:'设置'};
let profileId='',site='',live=[],epoch=0,delayed,fetching;
const route=()=>Object.hasOwn(routes,location.hash.slice(1))?location.hash.slice(1):'home';
const visibleBatches=()=>allBatches().filter(b=>!profileId||b.profileId===profileId);
const showProfile=p=>label(p)+' · '+p.id.slice(0,4);
const selectedName=()=>profileId?showProfile(profiles().find(p=>p.id===profileId)):'全部 Profile';
function go(to,filter=''){
  search.value='';site=filter;
  if(route()===to){render();scrollTo(0,0);}
  else location.hash=to;
}
function tool(label,action,glyph) {
  const b=button('',action,'icon-button',glyph); b.title=label;b.setAttribute('aria-label',label);return b;
}
function more(items,draw,limit=32,cls='archive'){
  const list=box(cls);
  let index=0;
  function append(){
    const last=Math.min(items.length,index+limit);
    while(index<last){list.append(draw(items[index],index));index++;}
    if(index<items.length){
      const next=button('继续显示 · 还有 '+(items.length-index)+' 项',()=>{next.remove();append();},'more','add');
      list.append(next);
    }
  }
  append();
  return list;
}
async function refresh(push=false){
  if(fetching)await fetching;
  fetching=(async()=>{
    await loadHub(push);
    live=await listWindows();
    if(!profiles().some(p=>p.id===profileId))profileId='';
    render();
  })();
  try{await fetching;}finally{fetching=null;}
}
async function complete(result){
  const {batch,closed,kept,skipped}=result;
  profileId='';site='';search.value='';
  if(route()!=='home')history.replaceState(null,'','#home');
  await refresh(true);scrollTo(0,0);
  const total=count(batch.windows);
  const msg='已保存 '+total+' 个标签 · 已关闭 '+closed+' 个 · 保持打开 '+kept+' 个'+(skipped?' · 跳过 '+skipped+' 个已变化的页面':'');
  if(!total){toast('没有可保存的页面，请刷新后再试');return;}
  const status=box('receipt',icon('shield',20),box('',el('strong','',msg),box('help','可在归档记录中按原窗口恢复。')),button('查看归档',()=>go('archive'),'small'));
  status.append(tool('收起',()=>status.remove(),'close'));view.prepend(status);
}
const start=selection=>collect(hub.me,complete,selection);
function chromeBar(active){
  const nav=$('#nav');nav.replaceChildren();
  for(const [key,name] of Object.entries(routes)){
    const tab=button(name,()=>go(key),'nav-button',key);
    if(key===active)tab.setAttribute('aria-current','page');
    if(key==='inbox'&&hub.inbox.length)tab.append(span('badge',hub.inbox.length));
    nav.append(tab);
  }
  const list=box('profile-list');
  const filter=(id,name,info,marker)=>{
    const b=button('',()=>{
      profileId=id;
      if(['settings','inbox'].includes(route()))go('home');else render();
    },'profile'+(profileId===id?' selected':''));
    b.append(marker,box('profile-text',el('strong','',name),info&&box('profile-type',info)),profileId===id?span('dot'):'');
    b.title=name+' '+info;list.append(b);
  };
  filter('','全部来源',profiles().length+' 个 Profile',icon('stacks',20));
  for(const p of profiles())filter(p.id,p.name,p.browser+' · '+p.id.slice(0,4)+(p===hub.me?' · 当前':''),avatar(p.name));
  $('#sources').replaceChildren(el('h2','','浏览器来源'),list,button('管理 Profile',()=>go('settings'),'manage','settings'));
  $('#foot').replaceChildren(row(icon('shield'),span('',hub.problem?'共享目录待授权':hub.dir?'已连接本地目录':'仅保存在本机')),box('version','TabOOM  /  0.1.0'));
  const sync=tool('刷新窗口和共享索引',()=>refresh(true),'refresh');
  $('#tools').replaceChildren(sync,button('收起标签',()=>start(),'primary','archive'));
}
function siteCard(s,max){
  const b=button('',()=>go('list',s.site),'site-card');
  const line=box('track',el('i'));line.firstChild.style.width=(100*s.windows/max)+'%';
  b.append(row(avatar(s.site),span('site-title',s.site)),line,
    box('site-meta',span('',el('b','',s.windows),' 个窗口'),span('',el('b','',s.batches),' 次归档'),span('',s.profiles+' 个来源')));
  return b;
}
function currentPanel(){
  const pages=live.flatMap(w=>w.tabs), n=pages.length;
  const unique=new Set(pages.map(t=>pageKey(t.url))).size;
  const hero=box('hero',box('hero-copy',row(icon('window',17),span('hero-label',showProfile(hub.me))),
    el('h1','',n?['打开了 ',el('em','',n),' 个标签']:'当前没有可归档的标签'),
    el('p','',n?live.length+' 个窗口　/　'+unique+' 个不同网页　/　'+(n-unique)+' 个重复标签':'仅统计当前 Profile 的普通网页。'),
    row(!!n&&button('保存当前窗口',()=>start(live.filter(w=>w.focused).length?live.filter(w=>w.focused):live.slice(0,1)),'hero-btn','window'),
    !!n&&button('选择窗口与标签',()=>start(),'hero-soft','list'),!n&&button('刷新标签',()=>refresh(),'hero-btn','refresh'))));
  const art=el('img','hero-art');art.src='desk.svg';art.alt='';hero.append(art);
  if(n&&!live.some(w=>w.focused)){
    const btn=$('.hero-btn',hero);btn.replaceChildren(icon('window'),'保存第一个窗口');
  }
  return hero;
}
function metrics(c) {
  const group=box('metrics');
  for(const [text,value,glyph,target] of [['归档批次',c.batches,'archive','archive'],['窗口快照',c.windows,'window','archive'],['去重网页',c.pages,'book','list'],['网站',c.sites,'sites','sites']]){
    const block=button('',()=>go(target),'metric');
    block.append(box('label',icon(glyph,16),text),box('num',value));group.append(block);
  }
  return group;
}
const reasons={pinned:'固定',audible:'有声音',draft:'可能有草稿',unreadable:'无法检查或读取'};
function tabLine({batch,win,tab},info=''){
  const status=tab.protectedReason?reasons[tab.protectedReason]:tab.discarded?'休眠时保存':'';
  const title=box('title',tab.title||tab.url);title.title=tab.title||tab.url;
  const url=box('url',tab.url);url.title=tab.url;
  const actions=box('tab-tools',status&&span('status',status),isMine(batch)&&tab.hasText&&button(tab.summary?'查看摘要':'正文与摘要',()=>readPage({batch,win,tab},refresh),'small','book'),
    button(isMine(batch)?'打开':'用原 Profile 打开',()=>openOriginal(batch,win,tab),'small','arrow'));
  return box('tab-row',box('tab-main',info&&box('origin',info),title,url),actions,tab.summary&&box('summary',span('summary-kind','AI 摘要'),tab.summary));
}
function deleteDialog(batch){
  modal('删除这次归档？',[hint('将永久删除 '+date(batch.createdAt)+' 的 '+count(batch.windows)+' 条标签记录和正文。已打开的标签不受影响。')],[closeBtn(),button('确认删除',async()=>{
    if(!isMine(batch))throw new Error('请到原 Profile 管理记录');
    await deleteBatch(batch.id);dlg.close();await refresh(true);toast(hub.problem?'本地已删除，共享目录待更新':'归档已删除');
  },'danger')]);
}
function batchCard(batch){
  const tabs=batch.windows.flatMap(w=>w.tabs);
  const sites=[...new Set(tabs.map(t=>siteKey(t.url)))];
  const summary=el('summary','',span('batch-icon',icon('archive',20)),box('batch-name',el('strong','',date(batch.createdAt)),box('subline',sites.slice(0,3).join('  ·  ')+(sites.length>3?' 等':''))),
    span('source-tag',sourceName(batch)),span('batch-info',batch.windows.length+' 个窗口　'+tabs.length+' 个标签'),icon('next'));
  const body=box('batch-body');
  const card=el('details','batch',summary,body);
  card.ontoggle=()=>{
    if(!card.open||body.childNodes.length)return;
    body.append(box('spread actions',button('恢复整批',()=>openOriginal(batch),'small','restore'),isMine(batch)&&button('删除归档',()=>deleteDialog(batch),'small danger')));
    batch.windows.forEach((win,i)=>{
      body.append(box('spread window-label',span('','窗口 '+(i+1)+' · '+win.tabs.length+' 个标签'),button('恢复窗口',()=>openOriginal(batch,win),'small','window')),
        more(win.tabs,tab=>tabLine({batch,win,tab}),20,'lines'));
    });
  };
  return card;
}
function pageCard(page){
  const first=page.occurrences[0];
  const summary=el('summary','',avatar(page.site),box('batch-name',el('strong','',page.title),box('subline',page.site+'　·　'+date(page.latest))),
    span('source-tag',new Set(page.occurrences.map(o=>o.batch.profileId)).size>1?'多个来源':sourceName(first.batch)),
    span('batch-info',page.windows+' 个窗口　'+page.occurrences.length+' 条记录'),icon('next'));
  const body=box('batch-body');
  const card=el('details','batch page',summary,body);
  card.ontoggle=()=>{
    if(card.open&&!body.childNodes.length)body.append(more(page.occurrences,o=>tabLine(o,sourceName(o.batch)+' · '+o.batch.profileId.slice(0,4)+'　/　'+date(o.batch.createdAt)+'　/　窗口 '+(o.batch.windows.indexOf(o.win)+1)),20,'lines'));
  };
  return card;
}
function showPages(archive,query){
  return box('',heading(query?'SEARCH RESULTS':'PAGES',query?'搜索结果':site||'全部网页',selectedName()+'　·　'+archive.counts.pages+' 个网页　·　'+archive.counts.tabs+' 条出现记录',
    site?button('清除网站筛选',()=>go('list'),'','close'):''),
    archive.pages.length?more(archive.pages,pageCard):empty(query?'未找到匹配的网页':'还没有网页',query?'试试更短的关键词，或切换到全部来源。':'从右上角收起标签后，就能在这里查看每个页面的来源。'));
}
async function queryLibrary(epochId,query,batches){
  const area=box('loading','正在本机搜索正文…');view.append(area);
  const terms=query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  // Scan a single saved batch at a time, retaining only matched terms for search.
  const matches=new Map();
  for(const batch of batches){
    if(!isMine(batch)||!batch.windows.some(w=>w.tabs.some(t=>t.hasText)))continue;
    const full=await getBatch(batch.id);
    if(epochId!==epoch)return;
    for(const win of full?.windows||[])for(const tab of win.tabs){
      const body=tab.text?.normalize('NFKC').toLowerCase();
      if(!body)continue;
      const found=terms.filter(term=>body.includes(term));
      if(found.length)matches.set([batch.id,win.id,tab.id].join('/'),found.join(' '));
    }
  }
  const filtered=batches.map(b=>({...b,windows:b.windows.map(w=>({...w,tabs:w.tabs.map(t=>({...t,text:matches.get([b.id,w.id,t.id].join('/'))}))}))}));
  if(epochId===epoch)area.replaceWith(showPages(buildLibrary(filtered,{query,site}),query));
}
function home(archive,batches){
  const result=box('',currentPanel(),section('归档概览',span('',selectedName())),metrics(archive.counts));
  if(!batches.length) {
    result.append(empty('归档从这里开始','收起标签后，按窗口找回页面，或在常用网站里查看哪些站点在不同窗口反复出现。'));
    if(!hub.dir)result.append(button('设置多 Profile 汇总',()=>go('settings'),'connect','folder'));
    return result;
  }
  const best=archive.sites.slice(0,3);
  result.append(section('常用网站',button('查看全部',()=>go('sites'),'link','arrow')),box('sites',best.map(s=>siteCard(s,Math.max(...best.map(s=>s.windows))))),
    section('最近归档',button('全部记录',()=>go('archive'),'link','arrow')),box('archive',batches.slice(0,5).map(batchCard)));
  return result;
}
function siteTable(stats) {
  const h=box('site-grid site-grid-head',...['网站','归档批次','窗口快照','不同日期','来源','不同网页'].map(t=>span('',t)));
  const grid=more(stats,s=>{
    const b=button('',()=>go('list',s.site),'site-grid');
    b.append(row(avatar(s.site),span('site-title',s.site)),...[s.batches,s.windows,s.days,s.profiles,s.pages].map(n=>span('',n)));
    return b;
  },50,'site-table');
  grid.prepend(h);
  return box('table-wrap',grid);
}
function render(){
  epoch++;const current=epoch;
  const page=route(),query=search.value.trim();
  chromeBar(query?'list':page);
  view.replaceChildren();
  if(hub.problem)view.append(box('offline',hub.problem,' ',button('前往设置',()=>go('settings'),'small')));
  if(query){queryLibrary(current,query,visibleBatches()).catch(e=>warning(e.message));return;}
  if(page==='settings'){view.append(settingsView(refresh));return;}
  if(page==='inbox'){view.append(inboxView(refresh));return;}
  const batches=visibleBatches(),archive=buildLibrary(batches,{site:page==='list'?site:''});
  if(page==='home')view.append(home(archive,batches));
  if(page==='archive')view.append(heading('HISTORY','归档记录',selectedName()+'　·　按保存时间展开，可恢复整批、一个窗口或单个网页。'),
    batches.length?more(batches,batchCard):empty('还没有归档','点击「收起标签」保存第一个窗口。'));
  if(page==='list')view.append(showPages(archive,''));
  if(page==='sites')view.append(heading('FREQUENT SITES','常用网站',selectedName()+'　·　优先按归档批次和窗口数排序，同一窗口里同一网站只计一次。'),
    archive.sites.length?siteTable(archive.sites):empty('尚无统计','归档后就能看到网站在不同窗口的出现情况。'),
    help('点击站点查看具体页面。日期按 UTC 计算，每次归档会产生新的窗口快照。'));
}
$('#searchBox').prepend(icon('search',19));
search.oninput=()=>{
  epoch++;clearTimeout(delayed);
  delayed=setTimeout(()=>{if(hub.me)render();},180);
};
document.addEventListener('keydown',e=>{
  if(dlg.open)return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search.select();search.focus();}
  if(e.key==='Escape'&&search.value){search.value='';render();}
});
window.onhashchange=()=>{search.value='';if(route()!=='list')site='';if(hub.me)render();scrollTo(0,0);};
$('#brand').onclick=e=>{e.preventDefault();go('home');};
chrome.runtime.onMessage.addListener(m=>{if(m.type==='refresh'&&!dlg.open)refresh().catch(e=>warning(e.message));});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&hub.me&&!dlg.open&&!fetching)refresh().catch(e=>warning(e.message));
});
view.append(box('loading','正在读取本地记录…'));
refresh(true).catch(e=>view.replaceChildren(empty('无法载入工作台',e.message),button('重新加载',()=>location.reload())));
