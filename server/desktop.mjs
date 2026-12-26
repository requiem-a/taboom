import {access,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {main} from './main.mjs';
import {createUiServer} from './ui.mjs';
import {defaultDataDirectory} from './hardening.mjs';

const uiRoot=fileURLToPath(new URL('../web/dist/',import.meta.url));
export async function startDesktop({dataDir=defaultDataDirectory(),root=uiRoot,uiPort=5173,apiPort}={}){
  await access(join(root,'index.html'));
  await mkdir(dataDir,{recursive:true});
  const portFile=join(dataDir,'desktop-port');
  let previous;
  try { previous=Number(await readFile(portFile,'utf8')); }
  catch(error){if(error.code!=='ENOENT')throw error;}
  // Keep the same port once profiles are paired. A takeover of that port must
  // be surfaced instead of silently moving a previously configured backend.
  const ports=apiPort?[apiPort]:previous?[previous]:[5175,5176,5177,43127];
  let backend,ui;
  for(const port of ports){
    try{
      backend=await main(['start','--data-dir',dataDir,'--port',String(port),
        '--ui-origin','http://127.0.0.1:'+uiPort,'--ui-origin','http://localhost:'+uiPort]);
      break;
    }catch(error){
      if(!['EADDRINUSE','EACCES'].includes(error.code)||port===ports.at(-1))throw error;
    }
  }
  try {
    const controllerToken=(await readFile(join(dataDir,'controller.token'),'utf8')).trim();
    const port=backend.app.server.address().port;
    ui=createUiServer({root,controllerToken,apiUrl:'http://127.0.0.1:'+port});
    await ui.listen(uiPort);
    await writeFile(portFile,String(port),'utf8');
    return {ui,port,async close(){await ui.close();await backend.close();}};
  }catch(error){
    await ui?.close();
    await backend.close();
    throw error;
  }
}

// Only the tray owns this pipe. Launch URLs never go to a file or an HTTP log.
async function run(){
  if(process.stdout.isTTY)throw new Error('Start the desktop application from TabOOM.exe');
  const desktop=await startDesktop();
  const input=createInterface({input:process.stdin,terminal:false});
  process.stdout.write('READY '+desktop.port+'\n');
  try{
    for await(const line of input){
      if(line==='open')process.stdout.write('OPEN '+desktop.ui.launchUrl()+'\n');
      if(line==='quit')break;
    }
  }finally{await desktop.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  run().then(()=>process.exit(0),error=>{
    console.error('Desktop startup failed: '+error.message);
    process.exit(1);
  });
}
