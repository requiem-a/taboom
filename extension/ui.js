const paths={
  home:'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',
  archive:'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',
  list:'M8 6h13 M8 12h13 M8 18h13 M3 6h.5 M3 12h.5 M3 18h.5',
  sites:'M4 20v-7h3v7z M11 20V4h3v16z M18 20V9h3v11z',
  settings:'M3 6h10 M17 6h4 M3 17h4 M11 17h10 M13 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  inbox:'M3 13l3-9h12l3 9v7H3z M3 13h6l2 3h2l2-3h6',
  add:'M12 5v14 M5 12h14',
  restore:'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v6l3 2',
  refresh:'M3 11a9 9 0 0 1 16-5l2 3 M21 3v6h-6 M21 13a9 9 0 0 1-16 5l-2-3 M3 21v-6h6',
  arrow:'M5 12h14 M13 6l6 6-6 6',
  search:'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0 M15 15l6 6',
  close:'M5 5l14 14 M19 5L5 19',
  shield:'M12 3l8 3v5q0 6-8 10-8-4-8-10V6z M8 12l3 3 5-6',
  window:'M3 4h18v16H3z M3 9h18 M6 6.5h.4 M9 6.5h.4',
  stacks:'M3 8l9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  book:'M4 5q3-2 8 1 5-3 8-1v14q-3-2-8 1-5-3-8-1z M12 6v14',
  sparkle:'M10 5q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8 M19 2v6 M16 5h6',
  user:'M16 8a4 4 0 1 1-8 0a4 4 0 0 1 8 0 M4 20a8 6 0 1 1 16 0',
  next:'M9 6l6 6-6 6',
  folder:'M3 5h7l2 3h9v12H3z M3 10h18',
  download:'M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4',
  pin:'M8 4h8l-1 6 3 3v1H6v-1l3-3z M12 14v7'
};
export const $ = (s, parent=document)=>parent.querySelector(s);
export function icon(name,size=17) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d', paths[name] || paths.next);
  for(const [k,v] of Object.entries({'aria-hidden':true,width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-linecap':'round','stroke-linejoin':'round','stroke-width':'1.8'})) svg.setAttribute(k,v);
  svg.append(path);
  return svg;
}
export function el(tag,cls,...children) {
  const item=document.createElement(tag);
  if(cls) item.className=cls;
  item.append(...children.flat().filter(v=>typeof v!=='boolean' && v!=null));
  return item;
}
export const box=(cls,...children)=>el('div',cls,...children);
export const span=(cls,...children)=>el('span',cls,...children);
export const row=(...children)=>box('row',...children);
export const hint=message=>box('hint',message);
export const help=message=>el('p','help',message);
export const empty=(title,desc)=>box('empty',el('b','',title),desc);
export const date=ms=>new Date(ms).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',...(new Date().getFullYear()===new Date(ms).getFullYear()?{}:{year:'numeric'})});
export const count=wins=>wins.reduce((n,w)=>n+w.tabs.length,0);
export function button(label,action,cls='',glyph=''){
  const b=el('button','button '+cls,glyph&&icon(glyph),label);
  b.type='button';
  b.addEventListener('click',async event=>{
    event.preventDefault();
    if(b.disabled)return;
    b.disabled=true;
    try {await action(event);}
    catch(e){if(e.name!=='AbortError')warning(e.message||'操作未完成，请重试');}
    finally { b.disabled=false; }
  });
  return b;
}
export function field(label,input,detail='') {
  return el('label','field',span('',label),input,detail&&el('small','',detail));
}
export function input(value='',placeholder='',type='text') {
  const it=el('input'); Object.assign(it,{type,placeholder,value,autocomplete:'off'});
  return it;
}
export function check(label,checked=false) {
  const it=input('','','checkbox');it.checked=checked;
  return {it,label:el('label','toggle',it,span('',label))};
}
export function select(items,current){
  const it=el('select');
  items.forEach(([value,name])=>it.add(new Option(name,value)));
  it.value=current;
  return it;
}
export const dlg=$('#modal');
let locked=false;
dlg.addEventListener('cancel',e=>{if (locked)e.preventDefault()});
export function modal(title,children,actions=[],lock=false) {
  locked=lock;
  const h=el('h2','',title);h.id='modal-title';
  const close=button('',()=>dlg.close(),'icon-button','close'); close.setAttribute('aria-label','关闭对话框');
  dlg.replaceChildren(box('modal-head',h,!lock&&close),box('modal-content',children),actions.length?box('modal-actions',actions):'');
  if(!dlg.open)dlg.showModal();
}
let timer;
export function toast(message){
  const t=$('#toast');t.textContent=message;t.hidden=false;
  clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,4800);
}
export function warning(message) {
  if(dlg.open){
    const content=$('.modal-content',dlg);
    $('.result.error',content)?.remove();
    content.append(box('result error',message));
    content.scrollTop=content.scrollHeight;
  }else toast(message);
}
export const closeBtn=(label='取消')=>button(label,()=>dlg.close());
export function avatar(value){
  const name=String(value||'T');
  const a=span('avatar',Array.from(name)[0].toUpperCase());
  a.dataset.color=String([...name].reduce((n,v)=>n+v.charCodeAt(0),0)%5);
  return a;
}
export function heading(kicker,title,desc,action=''){
  return box('heading',box('',span('eyebrow',kicker),el('h1','',title),el('p','',desc)),action);
}
export function section(title,action='') {return box('section-head',el('h2','',title),action);}
