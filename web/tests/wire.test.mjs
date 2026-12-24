import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgeAddress, endpoint, Wire, annexB, avcCodec, cropRegion } from '../wire.mjs';

const record = (tag, ...words) => {
  const b = Buffer.alloc(8 + words.length * 4);
  b.writeUInt32BE(b.length - 4); b.write(tag, 4);
  words.forEach((v, i) => b.writeUInt32BE(v, 8 + i * 4));
  return b;
};
const info = (nonce = 42, mode = 1) => record('INFO', 5, nonce, 1440, 810, 60, mode);

test('allows only private numeric IPv4 addresses and canonicalizes mirrors', () => {
  for (const address of ['127.0.0.1','169.254.1.1','192.167.1.1','172.32.0.1','192.168.1.1:0','010.0.0.1','goggles.local','http://192.168.1.1','10.0.0.1:65536','192.168.1.1?x=y'])
    assert.equal(endpoint(address), null, address);
  assert.equal(endpoint(' 192.168.4.1:47800 '), '192.168.4.1');
  assert.equal(endpoint('172.16.0.1:47900'), '172.16.0.1:47900');
  assert.equal(endpoint('172.31.0.1'), '172.31.0.1');
});

test('the bridge path also takes 127.0.0.1, and no other loopback', () => {
  assert.equal(bridgeAddress('127.0.0.1'), '127.0.0.1');
  assert.equal(bridgeAddress(' 127.0.0.1:47800 '), '127.0.0.1');
  assert.equal(bridgeAddress('127.0.0.1:5000'), '127.0.0.1:5000');
  assert.equal(bridgeAddress('192.168.4.1:47900'), '192.168.4.1:47900');
  for (const address of ['127.0.0.2','127.0.0.1:0','127.0.0.1:65536','127.0.0.1:','127.1','localhost','0.0.0.0','8.8.8.8','[::1]'])
    assert.equal(bridgeAddress(address), null, address);
});

test('parses split frames, preamble, multiplexed records, and uint32 fields', () => {
  const wire = new Wire(42);
  const bytes = Buffer.concat([Buffer.from('noise'), info(), record('FRAM', 0, 0, 0xffffffff, 0x01020304), record('STAT', 0,0,0,0,0,7,0,0,0,0,0,0,0), record('DONE')]);
  const events = [];
  for (let i = 0; i < bytes.length; i++) events.push(...wire.read(bytes.subarray(i, i + 1)));
  assert.deepEqual(events, [
    { type: 'info', width: 1440, height: 810, fps: 60 },
    { type: 'frame', sequence: 0xffffffff, data: Uint8Array.of(1,2,3,4) },
    { type: 'stats', dropped: 7 }, { type: 'end', reason: '' }
  ]);
});

test('validates nonce, format, preamble limit and record length', () => {
  assert.throws(() => [...new Wire(42).read(info(43))], /nonce/);
  assert.throws(() => [...new Wire(42).read(info(42, 0))], /H\.264/);
  assert.throws(() => [...new Wire(42).read(new Uint8Array(70_000))], /v5 INFO/);
  const wire = new Wire(42);
  assert.throws(() => [...wire.read(Buffer.concat([info(), Buffer.from([0x08,0xff,0xff,0xff,0,0,0,0])]))], /record length/);
  assert.throws(() => [...new Wire(42).read(Buffer.concat([info(), info(43)]))], /nonce/);
});

test('reads mixed Annex B start codes and derives AVC profile from SPS', () => {
  const sps = [0x67, 0x64, 0, 0x29, 1];
  const nals = annexB(Uint8Array.from([0,0,0,1, ...sps, 0,0,1, 0x68,0x04, 0,0,0,1, 0x65,0xac,0,0]));
  assert.deepEqual(nals.map(nalu => [...nalu]), [sps, [0x68,4], [0x65,0xac]]);
  assert.equal(avcCodec(nals[0]), 'avc1.640029');
});

test('center crops only excess width and preserves native 4:3 and narrower feeds', () => {
  assert.deepEqual(cropRegion(1440,810,true), { x: 180, y: 0, width: 1080, height: 810 });
  assert.deepEqual(cropRegion(640,640,true), { x: 0, y: 0, width: 640, height: 640 });
  assert.deepEqual(cropRegion(1440,810,false), { x: 0, y: 0, width: 1440, height: 810 });
});
