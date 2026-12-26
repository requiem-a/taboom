import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHTTPServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadModels } from '../server/main.mjs';

const entry = fileURLToPath(new URL('../server/main.mjs',import.meta.url));
const pause = milliseconds => new Promise(resolve=>setTimeout(resolve,milliseconds));
async function freePort() {
  const server=createServer();
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}
function launch(args) {
  const environment={...process.env};
  // The test must not inherit the user's API data or model configuration.
  for(const key of ['TABLOOM_DATA_DIR','TABLOOM_PORT','TABLOOM_MODELS_FILE','TABLOOM_UI_ORIGINS'])delete environment[key];
  const child=spawn(process.execPath,[entry,...args],{env:environment,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';
  child.stdout.on('data',data=>{output+=data;});
  child.stderr.on('data',data=>{output+=data;});
  const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
  return {child,closed,get output(){return output;}};
}
async function waitReady(process,port) {
  const until=Date.now()+8000;
  while(!process.output.includes(`TabOOM API listening at http://127.0.0.1:${port}`)) {
    if(process.child.exitCode!==null)assert.fail(`Server exited before listening: ${process.output}`);
    if(Date.now()>until)assert.fail(`Server did not become ready: ${process.output}`);
    await pause(25);
  }
}
async function waitExit(process) {
  let timer;
  try { return await Promise.race([process.closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Child process did not exit')),8000);})]); }
  finally {clearTimeout(timer);}
}
async function stop(process) {
  if(process.child.exitCode===null&&process.child.signalCode===null)process.child.kill('SIGTERM');
  await waitExit(process);
}
async function api(origin,token,route,method='GET',body) {
  const response=await fetch(origin+route,{method,headers:{Authorization:`Bearer ${token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json();
  assert.equal(response.ok,true,JSON.stringify(value));
  return value.data;
}

test('CLI serves health/schema, protects its token, locks the data directory and survives restart', {timeout:30000}, async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tabloom-cli-test-'));
  const port=await freePort(),origin=`http://127.0.0.1:${port}`;
  const children=[];
  try {
    let process=launch(['start','--data-dir',directory,'--port',String(port)]);children.push(process);
    await waitReady(process,port);
    const health=await (await fetch(origin+'/health')).json();
    assert.equal(health.data.status,'ok');
    assert.equal(typeof health.data.nonce,'string');
    assert.equal(typeof health.data.proof,'string');
    const token=(await readFile(path.join(directory,'controller.token'),'utf8')).trim();
    assert.match(token,/^tc_[A-Za-z0-9_-]{43}$/);
    assert.equal((await fetch(origin+'/openapi.json')).status,401,'the schema requires the controller credential');
    const schema=await (await fetch(origin+'/openapi.json',{headers:{Authorization:`Bearer ${token}`}})).json();
    const verbs=new Set(['get','put','post','delete','options','head','patch','trace']);
    assert.equal(Object.values(schema.paths).reduce((sum,path)=>sum+Object.keys(path).filter(key=>verbs.has(key)).length,0),37);
    assert.ok(schema.paths['/api/v1/windows'].get);
    assert.ok(schema.paths['/api/v1/session/verify'].post);
    assert.ok(schema.paths['/api/v1/pairings'].post);
    assert.deepEqual(schema.paths['/api/v1/pairings/redeem'].post.security,[]);
    assert.ok(!process.output.includes(token),'startup never logs bearer token');
    const input={id:randomUUID(),name:'CLI 测试资料',browser:'Chrome',directory:'Profile 2'};
    const registered=await api(origin,token,'/api/v1/profiles','POST',input);
    assert.equal(registered.profile.id,input.id);
    await api(origin,registered.token,`/api/v1/profiles/${input.id}/heartbeat`,'POST',{windows:[]});
    assert.equal((await api(origin,token,'/api/v1/windows')).length,1);
    const batch={id:randomUUID(),profileId:input.id,createdAt:Date.now(),windows:[{id:1,tabs:[{id:2,url:'https://example.com/',title:'持久记录',text:'重启后保留的中文正文'}]}]};
    assert.equal((await api(origin,token,'/api/v1/batches','POST',batch)).persisted,true);
    const secondPort=await freePort();
    const contender=launch(['start','--data-dir',directory,'--port',String(secondPort)]);children.push(contender);
    assert.equal((await waitExit(contender)).code,1,'second process is denied the same directory');
    assert.ok(!contender.output.includes(token));
    assert.equal((await api(origin,token,'/api/v1/profiles')).length,1,'first owner still serves requests');
    await stop(process);
    process=launch(['start','--data-dir',directory,'--port',String(port)]);children.push(process);
    await waitReady(process,port);
    assert.equal((await readFile(path.join(directory,'controller.token'),'utf8')).trim(),token);
    assert.deepEqual(await api(origin,token,'/api/v1/windows'),[],'live previews do not persist across restarts');
    assert.equal((await api(origin,token,`/api/v1/batches/${batch.id}?includeText=true`)).windows[0].tabs[0].text,'重启后保留的中文正文');
    assert.ok(!process.output.includes(token));
  } finally {
    await Promise.all(children.map(stop));
    await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});

test('CLI refuses invalid model configuration before opening its database or calling providers', {timeout:15000},async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tabloom-cli-invalid-'));
  let calls=0;
  const provider=createHTTPServer((_request,response)=>{calls++;response.end('{}');});
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  let process;
  try {
    const configuration=path.join(directory,'models.json');
    await writeFile(configuration,JSON.stringify([{id:'bad',provider:'unsupported',model:'test',endpoint:`http://127.0.0.1:${provider.address().port}/v1/chat/completions`,apiKey:'never-log-this-secret'}]));
    process=launch(['start','--data-dir',directory,'--port',String(await freePort()),'--models',configuration]);
    assert.equal((await waitExit(process)).code,1);
    assert.doesNotMatch(process.output,/never-log-this-secret|API listening/);
    assert.equal(calls,0);
    await assert.rejects(access(path.join(directory,'archive.sqlite')),{code:'ENOENT'});
    await assert.rejects(access(path.join(directory,'server.lock')),{code:'ENOENT'});
  } finally {
    if(process)await stop(process);
    await new Promise(resolve=>provider.close(resolve));
    await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});

test('CLI reports why the port is unavailable and how to retry instead of a bare failure', {timeout:15000},async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tabloom-cli-port-'));
  const blocker=createServer();
  await new Promise((resolve,reject)=>{blocker.once('error',reject);blocker.listen(0,'127.0.0.1',resolve);});
  let process;
  try {
    const port=blocker.address().port;
    process=launch(['start','--data-dir',directory,'--port',String(port)]);
    const exited=await waitExit(process);
    assert.equal(exited.code,1);
    assert.match(process.output,/EADDRINUSE/,'startup prints the underlying socket error');
    assert.match(process.output,/--port 5175/,'startup suggests another port');
    assert.doesNotMatch(process.output,/API listening/);
    await assert.rejects(access(path.join(directory,'server.lock')),{code:'ENOENT'});
  } finally {
    if(process)await stop(process);
    await new Promise(resolve=>blocker.close(resolve));
    await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});

test('model config resolves explicitly named environment credentials without mutating or logging them',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tabloom-model-config-'));
  const variable='TABLOOM_TEST_PRIVATE_'+randomUUID().replaceAll('-','');
  const original=process.env[variable];
  process.env[variable]='private-config-value';
  try {
    const filename=path.join(directory,'models.json');
    const config=[{id:'test',provider:'openai',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'test',apiKeyEnv:variable}];
    await writeFile(filename,JSON.stringify(config));
    const loaded=loadModels(filename);
    assert.equal(loaded[0].apiKey,'private-config-value');
    assert.equal(loaded[0].apiKeyEnv,undefined);
    assert.deepEqual(JSON.parse(await readFile(filename,'utf8')),config);
    delete process.env[variable];
    assert.throws(()=>loadModels(filename),/environment variable is missing/);
  } finally {
    if(original===undefined)delete process.env[variable];else process.env[variable]=original;
    await rm(directory,{recursive:true,force:true});
  }
});
