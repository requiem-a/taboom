import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Repository} from './repository.mjs';
import {CommandService,validateCommandPayload,assertProfileId} from './commands.mjs';
import {SummaryJobs} from './jobs.mjs';
import {extractSummary} from '../extension/summary.js';
import {authenticate,hashToken,newProfileToken,allowedOrigins} from './auth.mjs';
import {handleRequest as launchProfile} from '../helper/host.mjs';

export const VERSION='0.1.0';
const BODY_LIMIT=32*1024*1024;
const own=(o,k)=>Object.hasOwn(o,k);
function fail(status,message,code='INVALID_REQUEST'){throw Object.assign(new Error(message),{status,code});}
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
export function createApplication({dbPath,controllerToken,models=[],uiOrigins=[],runner,launcher=launchProfile,concurrency=1,log=()=>{}}){
  if(typeof controllerToken!=='string'||controllerToken.length<32)throw new Error('A controller token of at least 32 characters is required');
  const repository=new Repository({dbPath});
  const modelMap=new Map((models instanceof Map?[...models.values()]:models).map(m=>[m.id,{...m}]));
  let commands,jobs,origins;
  try {
    commands=new CommandService(repository.db);
    jobs=new SummaryJobs({db:repository.db,repository,models:modelMap,concurrency,...(runner?{runner}:{}),onError:event=>log(event)});
    origins=allowedOrigins(uiOrigins);
  } catch(error) { repository.close();throw error; }
  const controllerHash=hashToken(controllerToken);
  // Live previews are short-lived, separate from the durable archive.
  const previews=new Map();
  function forgetPreview(id){
    clearTimeout(previews.get(id)?.timer);
    previews.delete(id);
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
        res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type,Idempotency-Key');
        res.setHeader('Access-Control-Max-Age','600');res.writeHead(204);res.end();return;
      }
      const url=new URL(req.url,'http://127.0.0.1'),path=url.pathname,method=req.method;
      if(method==='GET'&&path==='/health'){respond(200,{status:stopping?'stopping':'ok',version:VERSION});return;}
      if(method==='GET'&&path==='/openapi.json'){
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.end(readFileSync(new URL('./openapi.json',import.meta.url)));return;
      }
      if(!path.startsWith('/api/v1/'))fail(404,'Route not found','NOT_FOUND');
      const auth=authenticate(req.headers.authorization,controllerHash,repository);
      if(!auth){res.setHeader('WWW-Authenticate','Bearer');fail(401,'A valid bearer token is required','UNAUTHORIZED');}
      if(stopping)fail(503,'Server is stopping','SERVER_STOPPING');
      if(method==='GET'&&path==='/api/v1/capabilities'){
        respond(200,{apiVersion:'v1',archive:{maxBodyBytes:BODY_LIMIT,maxWindows:100,maxTabs:2000,maxTextCharsPerTab:120000},
          restore:{originalProfileOnly:true,states:['queued','leased','started','succeeded','failed','cancelled','unknown'],automaticRetryAfterStart:false},
          summaries:{maxInputChars:16000,concurrency,automaticPaidRetry:false},storage:{local:true,engine:'SQLite',textLoadedOnDemand:true}});return;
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
        respond(200,[...previews.values()].map(item=>item.data)
          .filter(item=>!target||item.profileId===target));return;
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
          const body=fields(await readBody(req),action==='heartbeat'?['windows']:[]);
          if(own(body,'windows')){
            validateWindows(body.windows);
            forgetPreview(id);
            const data={profileId:id,updatedAt:Date.now(),windows:body.windows};
            previews.set(id,{data,timer:setTimeout(()=>forgetPreview(id),90_000).unref()});
          }
          repository.touchProfile(id);
          respond(200,action==='heartbeat'?repository.getProfile(id):commands.claim(id));return;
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
        queryOnly(url,[]);respond(200,[...modelMap.values()].map(m=>({id:m.id,provider:m.provider,model:m.model,origin:new URL(m.endpoint).origin,credentialConfigured:!!m.apiKey})));return;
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
      jobs.stop();repository.close();
    }
  };
}
