// Real-browser smoke test. Requires Node 24+, Go (or BRIDGE_BIN), Chrome, ffmpeg and OpenSSL.
// Uses a disposable browser profile and certificate, an HTTPS origin that goes offline, and a
// mock Screen Cast device on this host's private IPv4, or on GOGGLES_IP (127.0.0.1: as through adb forward). Never contacts real goggles or Pages.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as httpsServer } from 'node:https';
import { createServer as netServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { X509Certificate, createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
const root = fileURLToPath(new URL('../', import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), 'screencast-smoke-'));
const chrome = process.env.CHROME_BIN || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const prefix = '/tinkerglass-screencast-macos/';
const bind = (server, host) => new Promise((ok, no) => server.once('error', no).listen(0, host, () => ok(server.address().port)));
async function until(fn, label, timeout=10000) {
  const end = Date.now()+timeout;
  do { const value = await fn(); if (value) return value; await sleep(80); } while (Date.now() < end);
  throw new Error('Timed out: '+label);
}
const words = (...a) => {const b=Buffer.alloc(4*a.length); a.forEach((v,i)=>b.writeUInt32BE(v,i*4)); return b;};
const record=(tag,...body)=>{const b=Buffer.concat([Buffer.from(tag),...body]); return Buffer.concat([words(b.length),b]);};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const children=[], servers=[], sockets=new Set();
const launch=(bin,args,options={})=>{const p=spawn(bin,args,options);children.push(p);return p;};
function chromePipe(p) {
  let id=0, buf=Buffer.alloc(0);
  const pending=new Map(), errors=[];
  p.stdio[4].on('data', chunk=>{
    buf=Buffer.concat([buf,chunk]);
    let end;
    while((end=buf.indexOf(0))!==-1) {
      const msg=JSON.parse(buf.subarray(0,end)); buf=buf.subarray(end+1);
      if(msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      const waiter=pending.get(msg.id); if(!waiter) continue;
      pending.delete(msg.id);clearTimeout(waiter.timer);
      if(msg.error) waiter.no(Error(msg.error.message)); else waiter.ok(msg.result);
    }
  });
  p.on('exit',()=>{ for(const {no,timer} of pending.values()){clearTimeout(timer);no(Error('Chrome exited'));}pending.clear();});
  return {errors, call(method, params={}, sessionId) {return new Promise((ok,no)=>{
    const n=++id;
    const timer=setTimeout(()=>{pending.delete(n);no(Error('CDP timeout: '+method));},12000);
    pending.set(n,{ok,no,timer});p.stdio[3].write(JSON.stringify({id:n,method,params,sessionId})+'\0');
  });}};
}
let inspect;
try {
  const ips=Object.values(networkInterfaces()).flat().filter(i=>!i.internal&&i.family==='IPv4'&& /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(i.address));
  const ip=process.env.GOGGLES_IP||ips[0]?.address; assert.ok(ip,'A private IPv4 address is required on a local interface');
  const frame=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=lime:s=320x180:r=10,drawbox=x=0:y=0:w=34:h=180:c=red:t=fill,drawbox=x=286:y=0:w=34:h=180:c=blue:t=fill','-frames:v','1','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-f','h264','pipe:1']);
  let connects=0,active=0,quits=0;
  const goggles=netServer(sock=>{
    // Do not serve the synthetic camera to other machines on the LAN.
    if(sock.remoteAddress!==ip) {sock.destroy();return;}
    sockets.add(sock);connects++;active++;let pending=Buffer.alloc(0), ticker, seq=0;
    sock.on('error',()=>{});
    sock.on('close',()=>{sockets.delete(sock);clearInterval(ticker);active--;});
    sock.on('data',chunk=>{pending=Buffer.concat([pending,chunk]);
      while(pending.length>=8) {const n=pending.readUInt32BE(0)+4;if(n>128||n<8){sock.destroy();return;}if(pending.length<n)return;
        const packet=pending.subarray(0,n);pending=pending.subarray(n);const tag=packet.toString('ascii',4,8);
        if(tag==='HELO'&&!ticker&&packet.length===28) {
          sock.write(record('INFO',words(5,packet.readUInt32BE(12),320,180,10,1)));
          sock.write(record('STAT',words(0,0,0,0,0,3,0,0,0,0,0,0,0)));
          ticker=setInterval(()=>sock.write(record('FRAM',words(0,seq*100000,seq++),frame)),100);
        } else if(tag==='QUIT'){quits++;sock.end();}
      }
    });
  }); servers.push(goggles);
  const address=ip+':'+await bind(goggles,ip);
  const key=join(tmp,'key.pem'),cert=join(tmp,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-keyout',key,'-out',cert,'-days','1','-nodes','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  const crt=await readFile(cert), spki=createHash('sha256').update(new X509Certificate(crt).publicKey.export({type:'spki',format:'der'})).digest('base64');
  const site=httpsServer({key:await readFile(key),cert:crt},async(req,res)=>{
    const path=new URL(req.url,'http://example.test').pathname;
    if(!path.startsWith(prefix)){res.writeHead(404).end();return;}
    const name=path.slice(prefix.length)||'index.html';if(basename(name)!==name){res.writeHead(404).end();return;}
    try{const b=await readFile(join(root,'web',name));res.writeHead(200,{'Content-Type':mime[extname(name)]||'application/octet-stream','Cache-Control':'no-store'}).end(b);}catch{res.writeHead(404).end();}
  });servers.push(site);
  const siteOrigin='https://127.0.0.1:'+await bind(site,'127.0.0.1'),url=siteOrigin+prefix;
  let bridgeBin=process.env.BRIDGE_BIN;
  if(!bridgeBin){bridgeBin=join(tmp,'bridge');execFileSync(process.env.GO_BIN||'go',['build','-o',bridgeBin,'.'],{cwd:join(root,'bridge')});}
  const bridge=launch(bridgeBin,['-dev-origin',siteOrigin,...(ip==='127.0.0.1'?['-adb-forward',address.split(':')[1]]:[])],{stdio:['ignore','pipe','pipe']});
  let startup='';for(const stream of [bridge.stdout,bridge.stderr])stream.on('data',c=>startup+=c);
  const token=await until(()=>{if(bridge.exitCode!==null)throw Error('Bridge exited (is port 47802 already in use?)');return /web viewer:\s*([\w-]+)/.exec(startup)?.[1];},'bridge startup');
  const browser=launch(chrome,['--headless=new','--remote-debugging-pipe','--no-first-run','--no-default-browser-check','--disable-background-networking','--user-data-dir='+join(tmp,'profile'),'--ignore-certificate-errors-spki-list='+spki,'about:blank'],{stdio:['ignore','ignore','pipe','pipe','pipe']});
  browser.stderr.resume();const cdp=chromePipe(browser);
  console.log((await cdp.call('Browser.getVersion')).product);
  const {targetId}=await cdp.call('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.call('Target.attachToTarget',{targetId,flatten:true});
  const call=(method,params)=>cdp.call(method,params,sessionId);
  const js=async(expression)=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);return r.result.value;};
  inspect=()=>js('document.body?.innerText');
  await call('Runtime.enable');await call('Page.enable');
  // Grant the permission normally selected in Chrome's local network access prompt. No browser-global change.
  for(const name of ['localNetworkAccess','loopbackNetwork','localNetwork']) {
    try {await cdp.call('Browser.setPermission',{permission:{name},setting:'granted',origin:siteOrigin});} catch{/* permission taxonomy depends on Chrome release */}
  }
  await call('Page.navigate',{url});
  await until(()=>js('Boolean(navigator.serviceWorker?.controller)'), 'active service worker');
  const cache=await js(`(async()=>{const out=[];for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())out.push(new URL(r.url).pathname);return out})()`);
  assert.ok(cache.some(path=>path.endsWith('.mjs')),'expected cached app modules');
  site.closeAllConnections();await new Promise(ok=>site.close(ok));
  console.log('HTTPS origin stopped; reloading from service worker');
  // A full reload with HTTP cache disabled must still find the shell in Cache Storage.
  await call('Network.enable');await call('Network.setCacheDisabled',{cacheDisabled:true});
  await js('window.__previousSmokeDocument = true');await call('Page.reload',{ignoreCache:false});
  await until(()=>js('!window.__previousSmokeDocument && Boolean(navigator.serviceWorker?.controller) && document.readyState === "complete"'),'offline navigation');
  const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fill=(selector,value)=>js(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)}`);
  await click('#bridge-open');await fill('#token','deliberately-incorrect');await click('#bridge-connect');
  await until(()=>js(`document.querySelector('#bridge-notice').textContent.includes('token rejected')`),'visible invalid token error');
  await fill('#token',token);await click('#bridge-connect');
  await until(()=>js('!document.querySelector("#bridge").open'),'bridge accepted token offline');
  await click('#manage');await fill('#address',address);await click('#address-form button[type=submit]');await click('#addresses-close');
  async function addSource() {
    await click('#add-source');
    const did=await js(`(()=>{const b=[...document.querySelectorAll('#add-menu button')].find(e=>e.textContent.includes(${JSON.stringify(address)}));if(b)b.click();return !!b})()`);
    assert.ok(did,'mock address should be available from Add Source');
  }
  const pixels=()=>js(`Array.from(document.querySelectorAll('.viewport canvas'),c=>{
    const ctx=c.getContext('2d');const h=Math.floor(c.height/2);
    const pixel=x=>Array.from(ctx.getImageData(x,h,1,1).data).slice(0,3);
    return [c.width,c.height,pixel(1),pixel(Math.floor(c.width/2)),pixel(c.width-2)];})`);
  const green=([r,g,b])=>g>170 && r<90 && b<90;
  const red=([r,g,b])=>r>170 && g<90 && b<90;
  const blue=([r,g,b])=>b>170 && g<90 && r<90;
  for(let n=1;n<=4;n++) {
    await addSource();
    await until(async()=>{const p=await pixels();return p.length===n && p.every(([w,h,l,m,r])=>w/h===16/9 && red(l)&&green(m)&&blue(r));},n+' full-color mirror canvases');
    assert.equal(connects,1);assert.equal(active,1);
  }
  assert.ok(await js('document.querySelector("#add-source").disabled'),'source cap');
  await click('#crop');
  await until(async()=> (await pixels()).every(([w,h,l,m,r])=>w/h===4/3 && green(l)&&green(m)&&green(r)), '4:3 crop has no red/blue edges');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await until(()=>js(`Array.from(document.querySelectorAll('.metrics')).every(m=>{
    const values=Object.fromEntries(Array.from(m.querySelectorAll('.metric-label'),n=>[n.textContent,Number(n.nextElementSibling.textContent)]));
    return m.clientWidth>0 && m.scrollWidth<=m.clientWidth+1 && getComputedStyle(m.querySelector('.status')).display==='none' && values.Drop===3 && values.FPS>0 && values.Rate>0 && values.Peak>=values.Rate;})`),'compact metrics fit and report decoder FPS, 3 drops, bitrate and peak');
  assert.equal(await js('document.documentElement.scrollWidth<=window.innerWidth'),true);
  assert.equal(connects,1);console.log('1 → 4 canvases, 1 TCP session; colors, center crop and compact metrics verified');
  for(let n=3;n>=0;n--){await click('.tile .remove');await until(()=>js(`document.querySelectorAll('.tile').length===${n}`),'remove mirror');if(n)assert.equal(active,1);}
  await until(()=>active===0,'last mirror closes device TCP connection');
  assert.equal(quits,1,'graceful teardown');
  assert.deepEqual(cdp.errors,[]);
  console.log('Offline reconnect, H.264 decode, mirror teardown passed (QUIT records: '+quits+')');
} catch(err) {
  if(inspect) try {console.error(await inspect());}catch{}
  throw err;
} finally {
  for(const sock of sockets)sock.destroy();
  for(const s of servers){s.closeAllConnections?.();if(s.listening)s.close();}
  for(const p of children.reverse()){if(p.exitCode===null && !p.signalCode){p.kill('SIGTERM');await Promise.race([new Promise(ok=>p.once('exit',ok)),sleep(1000)]);if(p.exitCode===null&&!p.signalCode)p.kill('SIGKILL');}}
  await rm(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
