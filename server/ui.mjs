import {createBrowserLaunch} from './browser-launch.mjs';
import http from 'node:http';
import {readFile,realpath,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {randomBytes} from 'node:crypto';

const TOKEN=/^tc_[A-Za-z0-9_-]{43}$/;
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon',
  '.woff':'font/woff','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};

export function createUiServer({root,controllerToken,apiUrl,now=Date.now}){
  if(!TOKEN.test(controllerToken||''))throw new Error('A valid local controller token is required');
  if(!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(apiUrl))throw new Error('Expected a loopback API');
  const staticRoot=resolve(root);
  const launches=new Map();
  const launch=createBrowserLaunch();
  const server=http.createServer(async(req,res)=>{
    try{
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
      res.setHeader('Cache-Control','no-store');
      if(req.url==='/__taboom/open')return launch(req,res,'http://127.0.0.1:'+server.address().port,()=>ui.launchUrl());
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
      const port=server.address()?.port;
      if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)){res.writeHead(403);res.end();return;}
      const url=new URL(req.url,'http://127.0.0.1');
      let relative;
      try{relative=decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html';}
      catch{res.writeHead(400);res.end();return;}
      const candidate=resolve(staticRoot,relative);
      if(candidate!==staticRoot&&!candidate.startsWith(staticRoot+sep)){res.writeHead(404);res.end();return;}
      const filename=await realpath(candidate);
      if(filename!==staticRoot&&!filename.startsWith(staticRoot+sep)){res.writeHead(404);res.end();return;}
      if(!(await stat(filename)).isFile()){res.writeHead(404);res.end();return;}
      let body=await readFile(filename);
      const key=url.searchParams.get('taboom-dev-key');
      if(req.method==='GET' && relative==='index.html' && launches.has(key) && launches.get(key)>now()){
        launches.delete(key);
        const html=body.toString('utf8');
        body=Buffer.from(html.replace('</head>',`<meta name="taboom-controller-token" data-api="${apiUrl}" content="${controllerToken}"></head>`));
      }
      res.setHeader('Content-Type',TYPES[extname(filename).toLowerCase()]||'application/octet-stream');
      res.setHeader('Content-Length',String(body.length));
      res.writeHead(200);res.end(req.method==='HEAD'?undefined:body);
    }catch(error){
      if(error?.code==='ENOENT'){res.writeHead(404);res.end();return;}
      res.writeHead(500);res.end();
    }
  });
  const ui={
    server,
    // Only the local opener receives the one-time URL.
    launchUrl(){
      if(!server.listening)throw new Error('Console is not running');
      for(const [key,expires] of launches)if(expires<=now())launches.delete(key);
      if(launches.size>=8)launches.delete(launches.keys().next().value);
      const key=randomBytes(24).toString('base64url');
      launches.set(key,now()+60_000);
      return 'http://127.0.0.1:'+server.address().port+'/?taboom-dev-key='+key;
    },
    async listen(port=5173){
      await new Promise((resolveListen,reject)=>{
        server.once('error',reject);
        server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolveListen();});
      });
      return `http://127.0.0.1:${server.address().port}`;
    },
    async close(){launches.clear();if(server.listening)await new Promise(resolveClose=>server.close(resolveClose));}
  };
  return ui;
}

