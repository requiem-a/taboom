import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createUiServer} from '../server/ui.mjs';

test('local console serves the built app and reveals its controller credential only with the boot key', async t => {
  const root=await mkdtemp(join(tmpdir(),'taboom-ui-'));
  await mkdir(join(root,'assets'));
  await writeFile(join(root,'index.html'),'<!doctype html><html><head><title>TabOOM</title></head><body></body></html>');
  await writeFile(join(root,'assets','app.js'),'console.log("ready")');
  const token='tc_'+'A'.repeat(43);
  let time=0;
  const app=createUiServer({root,controllerToken:token,apiUrl:'http://127.0.0.1:5175',now:()=>time});
  const base=await app.listen(0);
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});

  const plain=await fetch(base+'/');
  assert.equal(plain.status,200);
  assert.doesNotMatch(await plain.text(),new RegExp(token));
  assert.equal(plain.headers.get('cache-control'),'no-store');

  const wrong=await fetch(base+'/?taboom-dev-key='+'C'.repeat(32));
  assert.doesNotMatch(await wrong.text(),new RegExp(token));
  const launch=app.launchUrl();
  assert.equal((await fetch(launch,{method:'HEAD'})).status,200);
  assert.match(await (await fetch(launch)).text(),new RegExp(`content="${token}">`));
  assert.doesNotMatch(await (await fetch(launch)).text(),new RegExp(token));
  const expired=app.launchUrl();
  time+=60_000;
  assert.doesNotMatch(await (await fetch(expired)).text(),new RegExp(token));
  assert.match(await (await fetch(app.launchUrl())).text(),new RegExp(token));
  assert.equal((await fetch(base+'/assets/app.js')).headers.get('content-type'),'text/javascript; charset=utf-8');
  assert.equal((await fetch(base+'/..%2f..%2fsecret.txt')).status,404);
  await app.close();
});

test('only a same-origin launch can open the fixed local console and no key returns to the caller', async () => {
  const {createBrowserLaunch} = await import('../server/browser-launch.mjs');
  const opened = [];
  let now = 0;
  const launch = createBrowserLaunch(url => opened.push(url), () => now);
  const origin = 'http://127.0.0.1:5173';
  const url = origin + '/?taboom-dev-key=local-only';
  const request = async (headers = {}, method = 'POST', target = url) => {
    let status;
    const req = {method,headers:{host:'127.0.0.1:5173',origin,'sec-fetch-site':'same-origin','x-taboom-launch':'1',...headers}};
    const res = {setHeader(){},writeHead(code){status=code;},end(body){assert.equal(body,undefined);}};
    await launch(req,res,origin,()=>target);
    return status;
  };
  assert.equal(await request({},'GET'),403);
  assert.equal(await request({origin:'http://localhost:9999'}),403);
  assert.equal(await request({'sec-fetch-site':'cross-site'}),403);
  assert.equal(await request({'x-taboom-launch':''}),403);
  assert.equal(await request({host:'example.org'}),403);
  assert.deepEqual(opened,[]);
  assert.equal(await request(),204);
  assert.equal(await request(),429);
  now+=11000;
  assert.equal(await request({},'POST','https://example.org/'),403);
  assert.deepEqual(opened,[url]);
});
