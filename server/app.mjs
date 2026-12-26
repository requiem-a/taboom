import http from 'node:http';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Repository} from './repository.mjs';
import {CommandService,validateCommandPayload,assertProfileId} from './commands.mjs';
import {SummaryJobs} from './jobs.mjs';
import {extractSummary} from '../extension/summary.js';
import {authenticate,hashToken,newProfileToken,allowedOrigins,newNonce,sessionProof,EXTENSION_ORIGIN} from './auth.mjs';
import {handleRequest as launchProfile} from '../helper/host.mjs';

export const VERSION='0.2.0';
const BODY_LIMIT=32*1024*1024;
const own=(o,k)=>Object.hasOwn(o,k);
function fail(status,message,code='INVALID_REQUEST',headers){throw Object.assign(new Error(message),{status,code,...(headers?{headers}:{})});}
function fields(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))fail(400,'Invalid request fields');
  return value;
}
function integer(value,name){
  if(!Number.isSafeInteger(value)||value<0)fail(400,'Invalid '+name);
  return value;
}
function validateWindows(windows){
  if(!Array.isArray(windows)||windows.length>1000)fail(400,'Invalid window list');
  const ids=new Set();
  let count=0;
  for(const win of windows){
    fields(win,['id','focused','minimized','total','tabs']);
    integer(win.id,'windowId');
    integer(win.total,'total');
    if(ids.has(win.id)||typeof win.focused!=='boolean'||typeof win.minimized!=='boolean'
      ||!Array.isArray(win.tabs)||win.tabs.length>win.total)fail(400,'Invalid window preview');
    ids.add(win.id);
    count+=win.tabs.length;
    if(count>10000)fail(400,'Too many preview tabs');
    for(const tab of win.tabs){
      fields(tab,['site','title','active','pinned','audible']);
      if(typeof tab.site!=='string'||!tab.site||tab.site.length>255||/[\s/?#@]/.test(tab.site)
        ||typeof tab.title!=='string'||tab.title.length>160
        ||['active','pinned','audible'].some(key=>typeof tab[key]!=='boolean'))fail(400,'Invalid tab preview');
    }
  }
}
function queryOnly(url,keys){
  const names=[...url.searchParams.keys()];
  if(names.some(k=>!keys.includes(k)||url.searchParams.getAll(k).length!==1))fail(400,'Invalid query parameters');
}
function limitOf(url,max=200){
  const raw=url.searchParams.get('limit');
  if(raw===null)return 50;
  if(!/^[1-9]\d*$/.test(raw)||Number(raw)>max)fail(400,'Invalid page limit');
  return Number(raw);
}
function includeText(url){
  const value=url.searchParams.get('includeText');
  if(value!==null&&!['true','false'].includes(value))fail(400,'includeText must be true or false');
  return value==='true';
}
async function readBody(req){
  if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')fail(415,'Content-Type must be application/json','UNSUPPORTED_MEDIA_TYPE');
  if(Number(req.headers['content-length'])>BODY_LIMIT)fail(413,'Request body exceeds 32 MiB','BODY_TOO_LARGE');
  let size=0;const chunks=[];
  for await(const chunk of req){
    size+=chunk.length;
    if(size>BODY_LIMIT)fail(413,'Request body exceeds 32 MiB','BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  catch{fail(400,'Request body must be valid JSON','INVALID_JSON');}
}
function projection(page){
  return {...page,occurrences:page.occurrences.map(({batch,win,tab})=>({
    batchId:batch.id,profileId:batch.profileId,profileName:batch.profileName,browser:batch.browser,
    createdAt:batch.createdAt,windowId:win.id,tabId:tab.id,index:tab.index,
    pinned:tab.pinned,active:tab.active,hasText:tab.hasText,...(tab.summary?{summary:tab.summary}:{})
  }))};
}
function pageCursor(raw){
  if(!raw)return null;
  let data;
  try{data=JSON.parse(Buffer.from(raw,'base64url').toString());}catch{fail(400,'Invalid pagination cursor');}
  if(!Array.isArray(data)||data.length!==2||!Number.isSafeInteger(data[0])||data[0]<0
    ||typeof data[1]!=='string'||data[1].length>16384)fail(400,'Invalid pagination cursor');
  return {latest:data[0],key:data[1]};
}
function pageResults(library){
  const next=library.nextCursor;
  return {
    items:library.pages.map(projection),
    nextCursor:next?Buffer.from(JSON.stringify([next.latest,next.key])).toString('base64url'):null,
    counts:library.counts
  };
}

/** Local API. Profile agents are the only code allowed to perform browser actions. */
export function createApplication({dbPath,controllerToken,models=[],uiOrigins=[],runner,launcher=launchProfile,concurrency=1,maxDbBytes,rateLimits,pairingTtlMs=120_000,log=()=>{}}){
  if(typeof controllerToken!=='string'||controllerToken.length<32)throw new Error('A controller token of at least 32 characters is required');
  if(!Number.isSafeInteger(pairingTtlMs)||pairingTtlMs<1||pairingTtlMs>120_000)throw new Error('Pairing ticket lifetime must be between 1 and 120000 ms');
  const repository=new Repository({dbPath,maxDbBytes});
  const modelMap=new Map((models instanceof Map?[...models.values()]:models).map(m=>[m.id,{...m}]));
  let commands,jobs,origins;
  try {
    commands=new CommandService(repository.db);
    jobs=new SummaryJobs({db:repository.db,repository,models:modelMap,concurrency,...(runner?{runner}:{}),onError:event=>log(event)});
    origins=allowedOrigins(uiOrigins);
  } catch(error) { repository.close();throw error; }
  const controllerHash=hashToken(controllerToken);
  /**
   * Per-credential request budgets. The archive API is local, but a stolen
   * Profile token previously had no ceiling on paid model calls or disk growth.
   */
  const budgets={general:900,batches:240,jobs:30,...(rateLimits||{})};
  const counters=new Map();
  function spend(key,limit,now=Date.now()){
    if(!Number.isInteger(limit)||limit<1)return;
    const current=counters.get(key);
    if(!current||now>=current.reset){
      counters.set(key,{count:1,reset:now+60_000});
      return;
    }
    if(++current.count>limit){
      const retry=Math.max(1,Math.ceil((current.reset-now)/1000));
      fail(429,'Too many requests','RATE_LIMITED',{'Retry-After':String(retry)});
    }
  }
  // Live previews are short-lived, separate from the durable archive.
  const previews=new Map();
  // One-use, short-lived capabilities let the already-authenticated console
  // pair the Extension currently open in that browser. Controller credentials
  // never cross the page-to-extension bridge.
  const pairings=new Map();
  function forgetPreview(id){
    clearTimeout(previews.get(id)?.timer);
    previews.delete(id);
  }
  function storePreview(id,windows){
    const previous=previews.get(id);
    clearTimeout(previous?.timer);
    const data={profileId:id,updatedAt:Math.max(Date.now(),(previous?.data.updatedAt??0)+1),windows};
    const timer=setTimeout(()=>forgetPreview(id),90_000).unref();
    previews.set(id,{data,timer});
    return data;
  }
  function renewPreview(id){
    const preview=previews.get(id);
    if(!preview)return false;
    clearTimeout(preview.timer);
    preview.timer=setTimeout(()=>forgetPreview(id),90_000).unref();
    return true;
  }
  // A rotating challenge lets the console prove it is talking to a real TabOOM
  // instance before it releases the controller token to that address.
  let challenge={value:newNonce(),expiresAt:0};
  function currentChallenge(now=Date.now()){
    if(now>=challenge.expiresAt){challenge={value:newNonce(),expiresAt:now+30_000};}
    return challenge.value;
  }
  let stopping=false,started=false,closed=false;
  const server=http.createServer(async(req,res)=>{
    const requestId=randomUUID();
    const respond=(status,data)=>{
      res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('X-Request-Id',requestId);res.end(JSON.stringify({data,requestId}));
    };
    const controller=auth=>{if(auth.role!=='controller')fail(403,'Controller credential required','CONTROLLER_REQUIRED');};
    const authorized=(auth,id)=>{if(auth.role==='profile'&&auth.profileId!==id)fail(403,'Cannot access another Profile','PROFILE_MISMATCH');};
    const scoped=(auth,url)=>{
      const target=url.searchParams.get('profileId')?.toLowerCase()||'';
      if(auth.role==='profile'&&target&&target!==auth.profileId)fail(403,'Cannot access another Profile','PROFILE_MISMATCH');
      return auth.role==='profile'?auth.profileId:target;
    };
    const batchFor=(auth,id)=>{
      const batch=repository.getBatch(id);
      if(!batch)fail(404,'Batch not found','BATCH_NOT_FOUND');authorized(auth,batch.profileId);return batch;
    };
    const jobFor=(auth,id)=>{
      const job=jobs.get(id);if(!job)fail(404,'Summary job not found','JOB_NOT_FOUND');authorized(auth,job.profileId);return job;
    };
    const commandFor=(auth,id)=>{
      commands.expire();const cmd=commands.get(id);
      if(!cmd)fail(404,'Command not found','COMMAND_NOT_FOUND');authorized(auth,cmd.profileId);return cmd;
    };
    const rateLimit=(auth,method,path)=>{
      const principal=auth.role+':'+(auth.role==='profile'?auth.profileId:'');
      spend(principal,budgets.general);
      if(method==='POST'&&path==='/api/v1/batches')spend(principal+':batches',budgets.batches);
      if(method==='POST'&&path==='/api/v1/summary-jobs')spend(principal+':jobs',budgets.jobs);
    };
    const idempotency=()=>{
      const key=req.headers['idempotency-key'];
      if(typeof key!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(key))fail(400,'A 1 to 128 character Idempotency-Key header is required','IDEMPOTENCY_KEY_REQUIRED');
      return key;
    };
    try{
      res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
      const port=server.address()?.port;
      if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))fail(403,'Invalid local host','HOST_REJECTED');
      const origin=req.headers.origin;
      if(origin){
        if(!origins.has(origin))fail(403,'Origin is not allowed','ORIGIN_REJECTED');
        res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Expose-Headers','X-Request-Id');
      }
      if(req.method==='OPTIONS'){
        res.setHeader('Access-Control-Allow-Methods','GET,POST,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type,Idempotency-Key,If-None-Match');
        res.setHeader('Access-Control-Max-Age','600');res.writeHead(204);res.end();return;
      }
      const url=new URL(req.url,'http://127.0.0.1'),path=url.pathname,method=req.method;
      const auth=authenticate(req.headers.authorization,controllerHash,repository);
      if(method==='GET'&&path==='/health'){
        const nonce=currentChallenge();
        respond(200,{status:stopping?'stopping':'ok',version:VERSION,nonce,proof:sessionProof(controllerToken,nonce)});return;
      }
      if(method==='GET'&&path==='/openapi.json'){
        if(!auth){res.setHeader('WWW-Authenticate','Bearer');fail(401,'A valid bearer token is required','UNAUTHORIZED');}
        controller(auth);
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.end(readFileSync(new URL('./openapi.json',import.meta.url)));return;
      }
      if(method==='POST'&&path==='/api/v1/pairings/redeem'){
        if(stopping)fail(503,'Server is stopping','SERVER_STOPPING');
        spend('pairings:redeem',60);
        if(origin && origin!==EXTENSION_ORIGIN)fail(403,'Use the browser extension to pair','EXTENSION_REQUIRED');
        queryOnly(url,[]);
        const data=fields(await readBody(req),['ticket']);
        if(typeof data.ticket!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(data.ticket))fail(400,'Invalid pairing ticket','PAIRING_TICKET_INVALID');
        const pairing=pairings.get(data.ticket);
        pairings.delete(data.ticket);
        if(!pairing||pairing.expiresAt<=Date.now())fail(410,'Pairing ticket expired. Start pairing again from the local console.','PAIRING_TICKET_EXPIRED');
        if(repository.getProfile(pairing.id))fail(409,'This browser Profile is already registered. Reconnect it from the browser settings page.','PROFILE_ALREADY_REGISTERED');
        const profile=repository.registerProfile(pairing);
        const token=newProfileToken(profile.id);
        repository.setAuthHash(profile.id,hashToken(token));
        respond(201,{profile,token});return;
      }
      if(!path.startsWith('/api/v1/'))fail(404,'Route not found','NOT_FOUND');
      if(!auth){res.setHeader('WWW-Authenticate','Bearer');fail(401,'A valid bearer token is required','UNAUTHORIZED');}
      if(stopping)fail(503,'Server is stopping','SERVER_STOPPING');
      rateLimit(auth,method,path);
      if(method==='GET'&&path==='/api/v1/capabilities'){
        respond(200,{apiVersion:'v1',archive:{maxBodyBytes:BODY_LIMIT,maxWindows:100,maxTabs:2000,maxTextCharsPerTab:120000},
          restore:{originalProfileOnly:true,states:['queued','leased','started','succeeded','failed','cancelled','unknown'],automaticRetryAfterStart:false},
          summaries:{maxInputChars:16000,concurrency,automaticPaidRetry:false},storage:{local:true,engine:'SQLite',textLoadedOnDemand:true}});return;
      }
      if(method==='POST'&&path==='/api/v1/session/verify'){
        controller(auth);
        const data=fields(await readBody(req),['challenge']);
        if(typeof data.challenge!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(data.challenge))fail(400,'A 16 to 128 character base64url challenge is required','INVALID_CHALLENGE');
        respond(200,{verified:true,nonce:currentChallenge(),proof:sessionProof(controllerToken,data.challenge)});return;
      }
      if(method==='POST'&&path==='/api/v1/pairings'){
        queryOnly(url,[]);
        controller(auth);
        const data=fields(await readBody(req),['id','browser','name','directory']);
        const id=assertProfileId(data.id);
        if(!['Chrome','Edge'].includes(data.browser)||typeof data.name!=='string'||!data.name.trim()||data.name.trim().length>100
          ||typeof (data.directory??'')!=='string'||((data.directory??'')&&!/^(Default|Profile [1-9]\d*)$/.test(data.directory)))fail(400,'Invalid pairing Profile','PAIRING_PROFILE_INVALID');
        if(repository.getProfile(id))fail(409,'This browser Profile is already registered. Use browser settings to reconnect it.','PROFILE_ALREADY_REGISTERED');
        for(const [ticket,item] of pairings)if(item.expiresAt<=Date.now()||item.id===id)pairings.delete(ticket);
        if(pairings.size>=256)fail(429,'Too many active pairing requests. Wait a minute and try again.','PAIRING_LIMIT_REACHED');
        const ticket=randomBytes(32).toString('base64url'),expiresAt=Date.now()+pairingTtlMs;
        pairings.set(ticket,{id,browser:data.browser,name:data.name.trim(),directory:data.directory??'',expiresAt});
        respond(201,{ticket,profileId:id,expiresAt});return;
      }
      if(method==='POST'&&path==='/api/v1/profiles'){
        controller(auth);const data=fields(await readBody(req),['id','browser','name','directory']);
        const exists=repository.getProfile(data.id),profile=repository.registerProfile(data);let token;
        if(!exists){token=newProfileToken(profile.id);repository.setAuthHash(profile.id,hashToken(token));}
        respond(exists?200:201,{profile,...(token?{token}:{})});return;
      }
      if(method==='GET'&&path==='/api/v1/profiles'){
        queryOnly(url,[]);respond(200,auth.role==='controller'?repository.listProfiles():[repository.getProfile(auth.profileId)]);return;
      }
      if(method==='GET'&&path==='/api/v1/windows'){
        queryOnly(url,['profileId']);
        const target=scoped(auth,url);
        if(target)assertProfileId(target);
        const items=[...previews.values()].map(item=>item.data)
          .filter(item=>!target||item.profileId===target).sort((a,b)=>a.profileId.localeCompare(b.profileId));
        const revision=items.map(item=>item.profileId+':'+item.updatedAt).join('|');
        const etag='"'+createHash('sha256').update(revision).digest('base64url')+'"';
        res.setHeader('ETag',etag);
        res.setHeader('Access-Control-Expose-Headers','X-Request-Id,ETag');
        if(req.headers['if-none-match']===etag){res.statusCode=304;res.setHeader('X-Request-Id',requestId);res.end();return;}
        respond(200,items);return;
      }
      let match=/^\/api\/v1\/profiles\/([^/]+)(?:\/(token|heartbeat|wake|commands\/claim))?$/.exec(path);
      if(match){
        const [,rawId,action]=match,id=assertProfileId(rawId);authorized(auth,id);
        const profile=repository.getProfile(id);if(!profile)fail(404,'Profile not found','PROFILE_NOT_FOUND');
        if(method==='GET'&&!action){respond(200,profile);return;}
        if(method==='PATCH'&&!action){
          const data=fields(await readBody(req),['name','directory']);respond(200,repository.registerProfile({...profile,...data}));return;
        }
        if(method==='POST'&&action==='token'){
          controller(auth);fields(await readBody(req),[]);const token=newProfileToken(id);
          repository.setAuthHash(id,hashToken(token));commands.revokeProfile(id);forgetPreview(id);respond(200,{profileId:id,token});return;
        }
        if(method==='POST'&&action==='wake'){
          controller(auth);fields(await readBody(req),[]);
          if(process.platform!=='win32'&&launcher===launchProfile)fail(501,'Profile launch is available on Windows only','PLATFORM_NOT_SUPPORTED');
          if(!profile.directory)fail(409,'Configure the original Profile directory first','PROFILE_DIRECTORY_REQUIRED');
          const result=await launcher({browser:profile.browser,directory:profile.directory});
          if(!result?.ok)fail(503,'Could not launch the original Profile. Check its installation and directory','PROFILE_LAUNCH_FAILED');
          respond(202,{requested:true,profileId:id,browser:profile.browser,directory:profile.directory});return;
        }
        if(method==='POST'&&['heartbeat','commands/claim'].includes(action)){
          if(auth.role!=='profile')fail(403,'A Profile credential is required','PROFILE_CREDENTIAL_REQUIRED');
          const body=fields(await readBody(req),action==='heartbeat'?['windows','windowChanges','removedWindowIds']:[]);
          if(own(body,'windows')&&(own(body,'windowChanges')||own(body,'removedWindowIds')))fail(400,'Send either a full preview or window changes');
          if(own(body,'windows')){
            validateWindows(body.windows);
            storePreview(id,body.windows);
          }else if(own(body,'windowChanges')||own(body,'removedWindowIds')){
            const changes=body.windowChanges??[],removed=body.removedWindowIds??[];
            validateWindows(changes);
            if(!Array.isArray(removed)||removed.length>1000||removed.some(value=>!Number.isSafeInteger(value)||value<0)
              ||new Set(removed).size!==removed.length)fail(400,'Invalid removed window IDs');
            const previous=previews.get(id);
            if(previous){
              const changedIds=new Set(changes.map(win=>win.id));
              if(removed.some(windowId=>changedIds.has(windowId)))fail(400,'A window cannot be changed and removed together');
              const byId=new Map(previous.data.windows.map(win=>[win.id,win]));
              for(const windowId of removed)byId.delete(windowId);
              for(const win of changes)byId.set(win.id,win);
              const windows=[...byId.values()];
              validateWindows(windows);
              storePreview(id,windows);
            }else renewPreview(id);
          }else renewPreview(id);
          repository.touchProfile(id);
          if(action==='heartbeat'){
            respond(200,{...repository.getProfile(id),previewKnown:previews.has(id)});return;
          }
          respond(200,commands.claim(id));return;
        }
      }
      if(method==='POST'&&path==='/api/v1/batches'){
        const raw=fields(await readBody(req),['id','profileId','profileName','browser','createdAt','windows']);
        const data={...raw,profileId:assertProfileId(raw.profileId)};
        authorized(auth,data.profileId);respond(201,{batch:repository.insertBatch(data),persisted:true});return;
      }
      if(method==='GET'&&path==='/api/v1/batches'){
        queryOnly(url,['profileId','limit','cursor']);
        respond(200,repository.listBatches({profileId:scoped(auth,url),limit:limitOf(url),cursor:url.searchParams.get('cursor')||''}));return;
      }
      match=/^\/api\/v1\/batches\/([^/]+)(?:\/windows\/(\d+)\/tabs\/(\d+)(?:\/(excerpt))?)?$/.exec(path);
      if(match){
        const [,id,win,tab,action]=match,batch=batchFor(auth,id);
        if(method==='DELETE'&&win===undefined){repository.deleteBatch(id);respond(200,{deleted:true,id});return;}
        if(method==='GET'){
          queryOnly(url,action==='excerpt'?[]:['includeText']);
          if(win===undefined){respond(200,includeText(url)?repository.getBatch(id,{includeText:true}):batch);return;}
          const record=repository.getTab(id,integer(Number(win),'windowId'),integer(Number(tab),'tabId'),{includeText:action==='excerpt'||includeText(url)});
          if(!record)fail(404,'Tab record not found','TAB_NOT_FOUND');
          respond(200,action==='excerpt'?{kind:'extractive',text:extractSummary(record.text||''),hasText:record.hasText,truncated:record.truncated}:record);return;
        }
      }
      if(method==='GET'&&path==='/api/v1/pages'){
        queryOnly(url,['profileId','query','site','limit','cursor']);
        respond(200,pageResults(repository.library({
          profileId:scoped(auth,url),query:url.searchParams.get('query')||'',site:url.searchParams.get('site')||'',
          limit:limitOf(url),cursor:pageCursor(url.searchParams.get('cursor')||''),includeSites:false
        })));return;
      }
      if(method==='GET'&&path==='/api/v1/stats'){
        queryOnly(url,['profileId']);respond(200,repository.stats({profileId:scoped(auth,url)}));return;
      }
      if(method==='GET'&&path==='/api/v1/sites'){
        queryOnly(url,['profileId','limit']);const {sites}=repository.stats({profileId:scoped(auth,url)});
        respond(200,{items:sites.slice(0,limitOf(url)),total:sites.length});return;
      }
      if(method==='GET'&&path==='/api/v1/models'){
        // A Profile agent needs the model list to queue work, not the operator's
        // provider topology. Endpoint origins stay controller-only.
        queryOnly(url,[]);respond(200,[...modelMap.values()].map(m=>({id:m.id,provider:m.provider,model:m.model,
          ...(auth.role==='controller'?{origin:new URL(m.endpoint).origin}:{}),credentialConfigured:!!m.apiKey})));return;
      }
      if(method==='POST'&&path==='/api/v1/summary-jobs'){
        const data=fields(await readBody(req),['batchId','windowId','tabId','modelId']),batch=batchFor(auth,data.batchId);
        respond(202,jobs.enqueue({...data,profileId:batch.profileId,idempotencyKey:idempotency()}));return;
      }
      if(method==='GET'&&path==='/api/v1/summary-jobs'){
        queryOnly(url,['profileId','limit']);respond(200,jobs.list({profileId:scoped(auth,url)||undefined,limit:limitOf(url)}));return;
      }
      match=/^\/api\/v1\/summary-jobs\/([^/]+)(?:\/(cancel|retry))?$/.exec(path);
      if(match){
        const [,id,action]=match;jobFor(auth,id);
        if(method==='GET'&&!action){respond(200,jobs.get(id));return;}
        if(method==='POST'&&action){
          fields(await readBody(req),[]);respond(action==='retry'?202:200,action==='cancel'?jobs.cancel(id):jobs.retry(id,{idempotencyKey:idempotency()}));return;
        }
      }
      if(method==='POST'&&path==='/api/v1/commands'){
        controller(auth);const raw=fields(await readBody(req),['profileId','type','payload']);
        const data={...raw,profileId:assertProfileId(raw.profileId)};
        if(!repository.getProfile(data.profileId))fail(404,'Target Profile not found','PROFILE_NOT_FOUND');
        if(!repository.getAuthHash(data.profileId))fail(409,'Target Profile needs enrollment','PROFILE_NOT_ENROLLED');
        const payload=validateCommandPayload(data.type,data.payload);
        if(data.type==='restore'){
          const batch=batchFor(auth,payload.batchId);
          payload.batchId=batch.id;
          if(batch.profileId!==data.profileId)fail(409,'Restore must target the original Profile','RESTORE_PROFILE_MISMATCH');
          const windows=batch.windows.filter(w=>payload.windowId===undefined||w.id===payload.windowId);
          if(!windows.length||payload.tabId!==undefined&&!windows.some(w=>w.tabs.some(t=>t.id===payload.tabId)))fail(404,'Restore selection not found','RESTORE_SELECTION_NOT_FOUND');
        }
        respond(202,commands.enqueue({...data,payload,idempotencyKey:idempotency()}));return;
      }
      if(method==='GET'&&path==='/api/v1/commands'){
        queryOnly(url,['profileId','limit']);commands.expire();respond(200,commands.list({profileId:scoped(auth,url)||undefined,limit:limitOf(url)}));return;
      }
      match=/^\/api\/v1\/commands\/([^/]+)(?:\/(start|complete|heartbeat|cancel))?$/.exec(path);
      if(match){
        const [,id,action]=match;commandFor(auth,id);
        if(method==='GET'&&!action){respond(200,commands.get(id));return;}
        if(method==='POST'&&action==='cancel'){controller(auth);fields(await readBody(req),[]);respond(200,commands.cancel(id));return;}
        if(method==='POST'&&['start','complete','heartbeat'].includes(action)){
          if(auth.role!=='profile')fail(403,'A Profile credential is required','PROFILE_CREDENTIAL_REQUIRED');
          const data=fields(await readBody(req),action==='complete'?['leaseToken','result','error','uncertain']:['leaseToken']);
          if(action==='complete'){
            const outcome={};if(own(data,'result'))outcome.result=data.result;if(own(data,'error'))outcome.error=data.error;
            if(own(data,'uncertain'))outcome.uncertain=data.uncertain;
            respond(200,commands.complete(auth.profileId,id,data.leaseToken,outcome));return;
          }
          respond(200,commands[action](auth.profileId,id,data.leaseToken));return;
        }
      }
      fail(404,'Route not found','NOT_FOUND');
    }catch(error){
      if(res.headersSent){res.destroy();return;}
      const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:500;
      if(status===500)log({code:'INTERNAL_ERROR',requestId});
      if(error.headers&&typeof error.headers==='object')for(const [name,value] of Object.entries(error.headers))res.setHeader(name,value);
      res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('X-Request-Id',requestId);
      res.end(JSON.stringify({error:{code:error.code||(status===500?'INTERNAL_ERROR':'INVALID_REQUEST'),message:status===500?'Internal server error':error.message},requestId}));req.resume();
    }
  });
  server.requestTimeout=30_000;server.headersTimeout=10_000;server.keepAliveTimeout=5_000;
  return {
    server,repository,commands,jobs,
    async listen(port=43127){
      if(started)throw new Error('Server is already running');
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});
      started=true;jobs.start();return 'http://127.0.0.1:'+server.address().port;
    },
    async close(){
      if(closed)return;closed=true;
      stopping=true;if(started)await new Promise(resolve=>server.close(resolve));
      for(const id of previews.keys())forgetPreview(id);
      pairings.clear();
      jobs.stop();repository.close();
    }
  };
}
