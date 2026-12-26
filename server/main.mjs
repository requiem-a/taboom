import {existsSync,mkdirSync,readFileSync,writeFileSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApplication} from './app.mjs';
import {newControllerToken} from './auth.mjs';
import {auditDataDirectory,defaultDataDirectory,hardenDataDirectory} from './hardening.mjs';
import {modelOrigin} from '../extension/summary.js';

export function loadModels(filename){
  if(!filename)return [];
  const entries=JSON.parse(readFileSync(filename,'utf8'));
  if(!Array.isArray(entries)||entries.length>20)throw new Error('Models configuration must be an array of at most 20 entries');
  const seen=new Set();
  return entries.map(item=>{
    if(!item||typeof item!=='object'||Object.keys(item).some(k=>!['id','provider','endpoint','model','apiKey','apiKeyEnv'].includes(k)))throw new Error('Invalid model configuration fields');
    if(typeof item.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(item.id)||seen.has(item.id))throw new Error('Model IDs must be unique identifiers');
    seen.add(item.id);modelOrigin(item);
    if(!['openai','ollama'].includes(item.provider)||typeof item.model!=='string'||!item.model.trim()||item.model.length>200)throw new Error('Invalid model provider or name');
    if(item.apiKey!==undefined&&typeof item.apiKey!=='string'||item.apiKeyEnv!==undefined&&typeof item.apiKeyEnv!=='string')throw new Error('Invalid model credential');
    if(item.apiKeyEnv&&!/^[A-Za-z_][A-Za-z0-9_]*$/.test(item.apiKeyEnv))throw new Error('Invalid API key environment variable name');
    if(item.apiKeyEnv&&!process.env[item.apiKeyEnv])throw new Error('A configured model API key environment variable is missing');
    return {id:item.id,provider:item.provider,endpoint:item.endpoint,model:item.model,apiKey:item.apiKeyEnv?process.env[item.apiKeyEnv]:(item.apiKey||'')};
  });
}
function controllerToken(dataDir){
  const filename=join(dataDir,'controller.token');
  try{writeFileSync(filename,newControllerToken()+'\n',{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  const token=readFileSync(filename,'utf8').trim();
  if(!/^tc_[A-Za-z0-9_-]{43}$/.test(token))throw new Error('Controller token file is invalid');
  return {token,filename};
}
function lockDirectory(dataDir){
  const filename=join(dataDir,'server.lock');
  for(let attempt=0;attempt<2;attempt++){
    let fd;
    try{
      fd=openSync(filename,'wx',0o600);
      writeFileSync(fd,JSON.stringify({pid:process.pid}));
      closeSync(fd);
      return ()=>{try{unlinkSync(filename);}catch(error){if(error.code!=='ENOENT')throw error;}};
    }catch(error){
      if(fd!==undefined)try{closeSync(fd);}catch{}
      if(error.code!=='EEXIST')throw error;
      let lock;
      try{lock=JSON.parse(readFileSync(filename,'utf8'));}catch{throw new Error('Server lock is invalid. Check that no server uses this data directory before removing server.lock');}
      if(!Number.isSafeInteger(lock.pid)||lock.pid<1)throw new Error('Invalid server lock process ID');
      let active=true;
      try{process.kill(lock.pid,0);}catch(error){if(error.code==='ESRCH')active=false;else throw error;}
      if(active)throw new Error('A server already owns this data directory');
      unlinkSync(filename);
    }
  }
  throw new Error('Could not acquire server data directory');
}
export async function main(args=process.argv.slice(2)){
  const command=args[0]&&!args[0].startsWith('-')?args.shift():'start';
  if(!['start','token','help'].includes(command))throw new Error('Supported commands are start, token and help');
  if(command==='help'){
    console.log('node server/main.mjs [start|token] [--data-dir PATH] [--port 43127] [--models FILE] [--ui-origin http://localhost:5173] [--concurrency 1] [--retention-days 0] [--max-db-bytes 2147483648] [--harden-acl]');
    return;
  }
  const legacyDataDir=resolve('.tabloom-data');
  const options={dataDir:resolve(defaultDataDirectory({legacyExists:existsSync(legacyDataDir)})),
    port:Number(process.env.TABLOOM_PORT||43127),models:process.env.TABLOOM_MODELS_FILE||'',
    origins:(process.env.TABLOOM_UI_ORIGINS||'').split(',').filter(Boolean),concurrency:1,
    retentionDays:0,maxDbBytes:2*1024*1024*1024,hardenAcl:false};
  while(args.length){
    if(args[0]==='--harden-acl'){args.shift();options.hardenAcl=true;continue;}
    const key=args.shift(),value=args.shift();
    if(value===undefined)throw new Error('Missing command option value');
    if(key==='--data-dir')options.dataDir=resolve(value);
    else if(key==='--port')options.port=Number(value);
    else if(key==='--models')options.models=resolve(value);
    else if(key==='--ui-origin')options.origins.push(value);
    else if(key==='--concurrency')options.concurrency=Number(value);
    else if(key==='--retention-days')options.retentionDays=Number(value);
    else if(key==='--max-db-bytes')options.maxDbBytes=Number(value);
    else throw new Error('Unknown command option');
  }
  if(!Number.isInteger(options.port)||options.port<1||options.port>65535)throw new Error('Port must be between 1 and 65535');
  if(!Number.isInteger(options.retentionDays)||options.retentionDays<0)throw new Error('Retention days must be zero (keep forever) or a positive integer');
  if(!Number.isInteger(options.maxDbBytes)||options.maxDbBytes<1024*1024)throw new Error('The archive size limit must be at least 1 MiB');
  mkdirSync(options.dataDir,{recursive:true,mode:0o700});
  const log=event=>console.error(JSON.stringify(event));
  // ACL tightening is opt-in: a single-user machine does not need its data
  // directory rewritten, and the default path must never change silently.
  if(options.hardenAcl){
    const audit=auditDataDirectory(options.dataDir);
    if(!audit.ok||audit.broad.length){
      if(hardenDataDirectory(options.dataDir,{log}).ok){
        log({code:'STORAGE_PERMISSION',message:'Broad local-account grants were removed from the data directory; the current user and required service principals remain'});
      }
    }
  }
  const credential=controllerToken(options.dataDir);
  if(command==='token'){console.log(credential.token);return;}
  const models=loadModels(options.models),unlock=lockDirectory(options.dataDir);
  let app;
  try{
    app=createApplication({dbPath:join(options.dataDir,'archive.sqlite'),controllerToken:credential.token,models,uiOrigins:options.origins,concurrency:options.concurrency,maxDbBytes:options.maxDbBytes,log});
    if(options.retentionDays>0){
      const removed=app.repository.pruneOlderThan(options.retentionDays);
      if(removed)log({code:'ARCHIVE_PRUNED',message:'Archives older than the retention window were removed',batches:removed});
    }
    const url=await app.listen(options.port);
    console.log('TabOOM API listening at '+url);
    console.log('API specification at '+url+'/openapi.json');
    console.log('Controller credential file at '+credential.filename);
  }catch(error){if(app)await app.close();unlock();throw error;}
  let closing=false;
  const close=async()=>{
    if(closing)return;closing=true;
    try{await app.close();}finally{unlock();}
  };
  process.once('SIGINT',()=>close().then(()=>process.exit(0)));
  process.once('SIGTERM',()=>close().then(()=>process.exit(0)));
  return {app,close};
}
export function reportStartupFailure(error){
  const code=error&&typeof error==='object'?error.code:undefined;
  const message=error&&error.message?error.message:String(error);
  console.error(`TabOOM API could not start${code?` (${code})`:''}: ${message}`);
  if(code==='EADDRINUSE'){
    console.error('The port is reserved or already in use. On Windows, Hyper-V, WSL or a container runtime can reserve a whole port range, so binding fails even though nothing is listening.');
    console.error('Start with another port: npm run start:dev-api -- --port 5175, then update the console service address and the extension option port.');
  }else if(code==='EACCES'){
    console.error('The selected port is not permitted for this user. Choose a port above 1024, for example --port 5175.');
  }
  console.error('Check the port, data directory, model configuration and Node.js version.');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{reportStartupFailure(error);process.exitCode=1;});
}
