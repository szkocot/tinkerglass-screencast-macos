import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Feed } from '../feed.mjs';
import { autoHost, AUTO_WS_PORT } from '../wire.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
function harness(t,permission){
  const sockets=[], original=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{permissions:{query:async()=>({state:permission.value})}}});
  globalThis.WebSocket=class {
    constructor(url,protocol){this.url=url;this.protocol=protocol;this.readyState=0;this.sent=[];sockets.push(this);}
    send(data){this.sent.push(Buffer.from(data));}
    close(){this.readyState=3;}
  };
  globalThis.VideoDecoder=class{};
  globalThis.EncodedVideoChunk=class{};
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('Auto must never automatically use the desktop bridge.');});
  const feed=new Feed('192.168.10.15',()=>{},()=>{});
  t.after(()=>{
    feed.stop();
    if(original)Object.defineProperty(globalThis,'navigator',original);else delete globalThis.navigator;
    delete globalThis.VideoDecoder;delete globalThis.EncodedVideoChunk;
  });
  return {sockets,feed,fetch};
}
test('Auto permits only one private IPv4 or an explicit single-label .local hostname',()=>{
  assert.equal(autoHost('192.168.10.15'),'192.168.10.15');
  assert.equal(autoHost('Synthetic-Peer.local'),'synthetic-peer.local');
  for(const s of ['8.8.8.8','127.0.0.1','192.168.10.15:1234','https://synthetic-peer.local','peer.local:1234','foo.bar.local','evil.com','peer','user@peer.local','peer.local/other','-name.local','name-.local'])
    assert.equal(autoHost(s),null,s);
});
test('Auto denied local-network permission means no connection and no bridge fallback',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'denied'});
  feed.connectAuto();await turn();
  assert.equal(sockets.length,0);assert.equal(fetch.mock.callCount(),0);
  assert.match(feed.status,/permission denied/i);
  assert.equal(feed.run,null);
});
test('Auto checks one fixed port on the explicit peer, negotiates v5, never exposes bridge credentials',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'granted'});
  feed.address='synthetic-peer.local';
  feed.connectAuto('must-not-be-sent');await turn();
  assert.equal(sockets.length,1);
  const ws=sockets[0];
  assert.equal(ws.url,'ws://synthetic-peer.local:'+AUTO_WS_PORT+'/v1/cast');
  assert.equal(ws.protocol,'tg-screencast.v5');
  ws.readyState=1;ws.onopen();
  const helo=ws.sent[0];assert.equal(helo.toString('ascii',4,8),'HELO');
  assert.equal(helo.readUInt32BE(8),5);assert.equal(helo.length,28);assert.equal(fetch.mock.callCount(),0);
  const info=Buffer.from('0000001c494e464f000000050000002a000005a00000032a0000003c00000001','hex');
  info.writeUInt32BE(helo.readUInt32BE(12),12);
  ws.onmessage({data:info.buffer.slice(info.byteOffset,info.byteOffset+info.byteLength)});
  assert.match(feed.status,/Waiting for an H.264 keyframe/);
});
test('Auto handles opaque unavailable/denied errors without automatic fallback',async t=>{
  const permission={value:'granted'};
  const {sockets,feed,fetch}=harness(t,permission);
  feed.connectAuto();await turn();sockets[0].onerror();await turn();
  assert.match(feed.status,/could not verify.*direct.*endpoint/i);
  assert.match(feed.status,/Bridge.*manually/i);
  assert.equal(fetch.mock.callCount(),0);
  feed.connectAuto();await turn();permission.value='denied';sockets[1].onerror();await turn();
  assert.match(feed.status,/permission denied/i);
  assert.doesNotMatch(feed.status,/bridge manually/i);
  assert.equal(fetch.mock.callCount(),0);
});
test('Auto protocol or nonce rejection after upgrade cannot downgrade to bridge',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'granted'});
  feed.connectAuto();await turn();
  const ws=sockets[0];ws.readyState=1;ws.onopen();
  const invalid=Buffer.from('0000001c494e464f0000000500000000000005a00000032a0000003c00000001','hex');
  ws.onmessage({data:invalid.buffer.slice(invalid.byteOffset,invalid.byteOffset+invalid.byteLength)});
  assert.match(feed.status,/nonce did not match/);
  assert.equal(feed.run,null);
  assert.equal(fetch.mock.callCount(),0);
});

test('cancellation while checking permission never opens a delayed socket',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'granted'});
  let release;
  navigator.permissions.query=()=>new Promise(r=>{release=r;});
  feed.connectAuto();feed.stop();
  release({state:'granted'});await turn();
  assert.equal(sockets.length,0);assert.equal(fetch.mock.callCount(),0);
});
test('Auto does not suggest fallback when browser permission cannot be established',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:undefined});
  feed.connectAuto();await turn();sockets[0].onerror();await turn();
  assert.match(feed.status,/could not verify direct websocket access or local-network permission/i);
  assert.doesNotMatch(feed.status,/Bridge manually/i);
  assert.equal(fetch.mock.callCount(),0);
});

const samplePair='0123456789abcdef'.repeat(4);
const asMessage=buf=>({data:buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)});
test('Paired Auto sends one binary PAIR then waits for exact PAOK before HELO',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'granted'});
  feed.connectPairedAuto(samplePair);await turn();
  const ws=sockets[0];ws.readyState=1;ws.onopen();
  assert.equal(ws.sent.length,1);
  assert.equal(ws.sent[0].toString('ascii',4,8),'PAIR');
  assert.equal(ws.sent[0].readUInt32BE(0),36);
  assert.deepEqual(ws.sent[0].subarray(8),Buffer.from(samplePair,'hex'));
  assert.equal(feed.run.pairToken,null);
  ws.onmessage(asMessage(Buffer.from('0000000450414f4b','hex')));
  assert.equal(ws.sent.length,2);
  assert.equal(ws.sent[1].toString('ascii',4,8),'HELO');
  assert.equal(fetch.mock.callCount(),0);
});
test('Paired Auto rejects wrong protocol and malformed PAOK without HELO or bridge fallback',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'granted'});
  feed.connectPairedAuto(samplePair);await turn();
  const wrong=sockets[0];wrong.protocol='wrong';wrong.readyState=1;wrong.onopen();
  assert.equal(wrong.sent.length,0);assert.equal(feed.run,null);
  feed.connectPairedAuto(samplePair);await turn();
  const ws=sockets[1];ws.readyState=1;ws.onopen();
  ws.onmessage(asMessage(Buffer.from('0000000550414f4b00','hex')));
  assert.equal(ws.sent.length,1);assert.equal(feed.run,null);
  assert.equal(fetch.mock.callCount(),0);
});
test('Paired Auto validates exact 64 hex code, clears it on denial/cancel and never dials invalid targets',async t=>{
  const {sockets,feed,fetch}=harness(t,{value:'denied'});
  feed.connectPairedAuto('short');assert.match(feed.status,/64.*hex/i);
  feed.connectPairedAuto(samplePair);const buffer=feed.run.pairToken;await turn();
  assert.equal(sockets.length,0);assert.equal(feed.run,null);assert.ok(buffer.every(b=>b===0));
  assert.equal(fetch.mock.callCount(),0);
  feed.address='example.com';feed.connectPairedAuto(samplePair);await turn();
  assert.equal(sockets.length,0);assert.equal(feed.run,null);
});
