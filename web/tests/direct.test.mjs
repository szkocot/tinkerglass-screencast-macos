import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Feed } from '../feed.mjs';
import { directAddress } from '../wire.mjs';

test('direct address requires a private IPv4 and explicit port, with no arbitrary URL',()=>{
  assert.equal(directAddress('192.168.10.15:47999'),'192.168.10.15:47999');
  assert.equal(directAddress('192.168.10.15:47800'),'192.168.10.15:47800');
  for(const s of ['192.168.10.15','192.168.10.15:0','8.8.8.8:12','127.0.0.1:12','127.0.0.1:47800','127.0.0.1','localhost:47800','192.168.1.1:3/foo','user@192.168.10.15:12','http://192.168.10.15:12'])
    assert.equal(directAddress(s),null,s);
});
test('direct feed sends v5 HELO once, consumes v5 binary records and QUITs on stop', t=>{
  const sockets=[];
  class MockSocket {
    constructor(url,protocol){this.url=url;this.protocol=protocol;this.readyState=0;this.sent=[];sockets.push(this);}
    send(data){this.sent.push(Buffer.from(data));}
    close(){this.readyState=3;}
  }
  t.mock.method(globalThis,'fetch',()=>{throw Error('direct must not fetch bridge');});
  globalThis.WebSocket=MockSocket;
  globalThis.VideoDecoder=class{};
  globalThis.EncodedVideoChunk=class{};
  const feed=new Feed('192.168.10.15:47999',()=>{},()=>{});
  t.after(()=>{feed.stop();delete globalThis.VideoDecoder;delete globalThis.EncodedVideoChunk;});
  feed.connectDirect();
  const ws=sockets[0];
  assert.equal(ws.url,'ws://192.168.10.15:47999/v1/cast');
  assert.equal(ws.protocol,'tg-screencast.v5');
  assert.equal(ws.binaryType,'arraybuffer');
  ws.readyState=1;ws.onopen();
  const helo=ws.sent[0];
  assert.equal(helo.toString('ascii',4,8),'HELO');
  assert.equal(helo.readUInt32BE(8),5);
  assert.notEqual(helo.readUInt32BE(12),0);
  assert.equal(helo.readUInt32BE(16),1);
  const info=Buffer.from('0000001c494e464f000000050000002a000005a00000032a0000003c00000001','hex');
  info.writeUInt32BE(helo.readUInt32BE(12),12);
  ws.onmessage({data:info.buffer.slice(info.byteOffset,info.byteOffset+info.byteLength)});
  assert.match(feed.status,/Waiting for an H.264 keyframe/);
  feed.stop();
  assert.equal(ws.sent[1].toString('ascii',4,8),'QUIT');
  assert.equal(ws.readyState,3);
  assert.equal(feed.run,null);
});

test('cancelling an unopened direct session sends no QUIT or bridge fallback', t=>{
  let socket;
  class MockSocket {
    constructor(url,protocol){this.protocol=protocol;this.readyState=0;this.sent=[];socket=this;}
    send(data){this.sent.push(Buffer.from(data));}
    close(){this.readyState=3;}
  }
  t.mock.method(globalThis,'fetch',()=>{throw Error('direct must not fetch bridge');});
  globalThis.WebSocket=MockSocket;
  globalThis.VideoDecoder=class{};
  globalThis.EncodedVideoChunk=class{};
  const feed=new Feed('192.168.10.15:47999',()=>{},()=>{});
  t.after(()=>{feed.stop();delete globalThis.VideoDecoder;delete globalThis.EncodedVideoChunk;});
  feed.connectDirect();
  socket.readyState=1;
  socket.onopen();
  feed.stop();
  assert.equal(socket.sent.length,1);
  assert.equal(socket.sent[0].toString('ascii',4,8),'HELO');
  assert.equal(socket.readyState,3);
  assert.equal(socket.onmessage,null);
});
