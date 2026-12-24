import { Wire, annexB, avcCodec, directAddress, autoHost, AUTO_WS_PORT } from './wire.mjs';

const DIRECT_HELP = 'Direct WebSocket unavailable. Check the address, the experimental listener, and browser local network permission.';
const permissionDenied = 'Local network permission denied. Allow it in your browser and retry. No transport selected.';
async function localNetworkPermission() {
  let timer;
  try {
    return await Promise.race([
      (async () => {
        // Do not probe deprecated combined permission names or weaken browser policy.
        const result = await globalThis.navigator?.permissions?.query({name:'local-network'});
        return result?.state ?? 'unknown';
      })(),
      new Promise(resolve => {timer = setTimeout(()=>resolve('unknown'),500);})
    ]);
  } catch { return 'unknown'; }
  finally { clearTimeout(timer); }
}
const command = (tag, ...words) => {
  const bytes = new Uint8Array(8 + 4 * words.length), view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length - 4);
  bytes.set([...tag].map(c => c.charCodeAt(0)), 4);
  words.forEach((v, i) => view.setUint32(8 + i * 4, v));
  return bytes;
};
const clearPairToken = run => { run.pairToken?.fill(0); run.pairToken = null; };
const pairingRecord = token => {
  const bytes = new Uint8Array(40);
  new DataView(bytes.buffer).setUint32(0, 36);
  bytes.set([0x50, 0x41, 0x49, 0x52], 4); // PAIR
  bytes.set(token, 8);
  return bytes;
};
const BRIDGE = 'http://127.0.0.1:47802';
const NETWORK_HELP = 'Cannot reach the local bridge. Start it, confirm this app’s origin is allowed, and allow local network access in Chrome or Edge.';
const ERRORS = {
  400: 'The bridge rejected this address or port. For 127.0.0.1, start a bridge newer than v0.2.0 with -adb-forward and the same port.',
  401: 'Bridge token rejected. Copy the current token from the running bridge.',
  403: 'The bridge denied access. Check the allowed website origin and browser local network permission.',
  429: 'The bridge is at its stream limit.',
  502: 'The bridge could not connect to the goggles. Check the address, Wi-Fi (or adb forward) and Screen Cast.',
  503: 'The bridge is busy or at its stream limit.',
  504: 'The goggles did not respond. Check the address, Wi-Fi and Screen Cast.'
};

async function bridgeRequest(path, token, signal) {
  let response;
  try {
    response = await fetch(BRIDGE + path, {
      headers: { Authorization: 'Bearer ' + token },
      signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer'
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(NETWORK_HELP);
  }
  if (!response.ok) {
    if (response.body) void response.body.cancel().catch(() => {});
    throw new Error(ERRORS[response.status] || 'Local bridge returned HTTP ' + response.status + '.');
  }
  return response;
}

export async function checkBridge(token, signal) {
  const timeout = AbortSignal.timeout(6000);
  const response = await bridgeRequest('/v1/health', token, signal ? AbortSignal.any([signal, timeout]) : timeout);
  if (response.body) void response.body.cancel().catch(() => {});
}

const same = (a, b) => a && a.length === b.length && a.every((value, i) => value === b[i]);

function keyAccessUnit(sps, pps, nals) {
  const parts = [sps, pps, ...nals.filter(nal => ![7, 8, 9].includes(nal[0] & 31))];
  const result = new Uint8Array(parts.reduce((size, nal) => size + nal.length + 4, 0));
  let i = 0;
  for (const nal of parts) {
    result[i + 3] = 1;
    result.set(nal, i + 4);
    i += nal.length + 4;
  }
  return result;
}

export class Feed {
  constructor(address, onChange, onFrame) {
    this.address = address;
    this.onChange = onChange;
    this.onFrame = onFrame;
    this.status = 'Connect the local bridge to start this source.';
    this.metrics = null;
  }

  stop(status = 'Disconnected.') {
    const current = this.run;
    this.run = null;
    if (current) {
      current.controller.abort();
      clearPairToken(current);
      current.closeSocket?.();
      clearInterval(current.timer);
      this.closeDecoder(current);
    }
    this.status = status;
    this.onChange(this);
  }

  closeDecoder(run) {
    const decoder = run.decoder;
    run.decoder = null;
    if (decoder && decoder.state !== 'closed') decoder.close();
  }

  connect(token) {
    this.metrics = null;
    if (!token) {
      this.stop('Connect the local bridge to start this source.');
      return;
    }
    const run = this.begin();
    if (run) void this.read(run, token);
  }

  begin() {
    this.metrics = null;
    this.stop('Connecting…');
    if (!globalThis.VideoDecoder || !globalThis.EncodedVideoChunk) {
      this.stop('H.264 WebCodecs needs Chrome or Edge on HTTPS or localhost.');
      return;
    }
    const now = performance.now();
    const run = {
      controller: new AbortController(), started: now, sampled: now,
      bytes: 0, frames: 0, skipped: 0, peak: 0, frameIndex: 0
    };
    this.run = run;
    this.onChange(this);
    run.timer = setInterval(() => this.tick(run), 1000);
    return run;
  }

  connectDirect() {
    const address = directAddress(this.address);
    if (!address) { this.stop('Enter an explicit private IPv4 address and WebSocket port.'); return; }
    const run = this.begin();
    if (!run) return;
    this.openDirect(run, address);
  }

  connectAuto() { this.beginAuto(null); }

  connectPairedAuto(code) {
    if (typeof code !== 'string' || !/^[0-9a-f]{64}$/i.test(code)) {
      this.stop('Enter a fresh 64-character hexadecimal pairing code from the trusted Screen Cast panel.');
      return;
    }
    const token = Uint8Array.from(code.match(/../g), hex => parseInt(hex, 16));
    this.beginAuto(token);
  }

  beginAuto(token) {
    const host = autoHost(this.address);
    if (!host) { token?.fill(0); this.stop('Enter one private IPv4 or an explicit .local hostname, without a port.'); return; }
    const run = this.begin();
    if (!run) { token?.fill(0); return; }
    run.auto = true;
    run.pairedMode = token !== null;
    run.pairToken = token;
    this.status = 'Checking local network permission…';
    this.onChange(this);
    void this.checkAuto(run, host);
  }

  async checkAuto(run, host) {
    const permission = await localNetworkPermission();
    if (this.run !== run) return;
    if (permission === 'denied') { this.stop(permissionDenied); return; }
    this.status = 'Checking direct WebSocket capability…';
    this.onChange(this);
    this.openDirect(run, host + ':' + AUTO_WS_PORT);
  }

  async autoUnavailable(run) {
    if (this.run !== run || run.failing) return;
    run.failing = true;
    // WebSocket errors are intentionally opaque: a failed HTTP upgrade may be refusal,
    // a closed port, browser policy or a missing implementation. Do not silently downgrade.
    const permission = await localNetworkPermission();
    if (this.run !== run) return;
    if (permission === 'denied') this.stop(permissionDenied);
    else if (run.pairedMode) this.stop('Could not establish the paired direct connection. Confirm the trusted address, local network access and a fresh pairing code. No automatic fallback.');
    else if (run.upgraded) this.stop('Direct transport opened but negotiation or streaming failed. No automatic fallback.');
    else if (permission === 'granted') this.stop('Could not verify a direct WebSocket endpoint (unavailable, unsupported or refused). Use Bridge manually only for a trusted private IP.');
    else this.stop('Could not verify direct WebSocket access or local-network permission. Check browser permission and the named host. No automatic fallback.');
  }

  openDirect(run, address) {
    run.direct = true;
    const nonce = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    const wire = new Wire(nonce);
    let ws;
    try {
      ws = new WebSocket('ws://' + address + '/v1/cast', 'tg-screencast.v5');
    } catch { if (run.auto) void this.autoUnavailable(run); else this.stop(DIRECT_HELP); return; }
    ws.binaryType = 'arraybuffer';
    run.closeSocket = () => {
      if (ws.readyState === 1 && run.format) {
        try { ws.send(command('QUIT')); } catch { /* closing */ }
      }
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
    };
    ws.onopen = () => {
      if (this.run !== run || run.failing) return;
      run.upgraded = true;
      this.status = 'Waiting for Screen Cast v5…';
      this.onChange(this);
      try {
        if (ws.protocol !== 'tg-screencast.v5') throw Error('Unsupported WebSocket subprotocol.');
        if (run.pairedMode) {
          if (!run.pairToken) throw Error('A fresh pairing code is required.');
          const bytes = pairingRecord(run.pairToken);
          run.waitingForPair = true;
          this.status = 'Waiting for one-time pairing confirmation…';
          this.onChange(this);
          try { ws.send(bytes); } finally { bytes.fill(0); clearPairToken(run); }
        } else ws.send(command('HELO', 5, nonce, 1, 0, 0));
      } catch (e) { this.stop(e.message); }
    };
    ws.onmessage = event => {
      if (this.run !== run || run.failing) return;
      try {
        // Exactly one complete wire record per binary message for this experiment.
        if (!(event.data instanceof ArrayBuffer)) throw Error('Direct Screen Cast: binary records only.');
        const bytes = new Uint8Array(event.data);
        if (bytes.length < 8 || bytes.length > 8_388_612 ||
            new DataView(bytes.buffer).getUint32(0) !== bytes.length - 4)
          throw new Error('Invalid direct Screen Cast WebSocket message.');
        if (run.pairedMode && !run.pairConfirmed) {
          if (!run.waitingForPair || bytes.length !== 8 || new DataView(bytes.buffer).getUint32(4) !== 0x50414f4b)
            throw Error('Pairing rejected: expected PAOK. Start a fresh pairing on the trusted goggles.');
          run.waitingForPair = false;
          run.pairConfirmed = true;
          this.status = 'Waiting for Screen Cast v5…';
          this.onChange(this);
          ws.send(command('HELO', 5, nonce, 1, 0, 0));
          return;
        }
        if (run.auto && !run.format && (bytes.length !== 32 || new DataView(bytes.buffer).getUint32(4) !== 0x494e464f))
          throw new Error('Direct endpoint did not send Screen Cast INFO. No automatic fallback.');
        this.consume(run, wire, bytes);
      } catch (e) { this.stop(e.message); }
    };
    ws.onerror = () => { if (this.run === run) { if (run.auto) void this.autoUnavailable(run); else this.stop(DIRECT_HELP); } };
    ws.onclose = () => {
      if (this.run !== run) return;
      if (run.auto && !run.upgraded) void this.autoUnavailable(run);
      else if (!run.failing) this.stop(run.pairedMode && !run.pairConfirmed ? 'Pairing closed or rejected. Start a fresh pairing on the trusted goggles.' : 'Direct Screen Cast closed.');
    };
  }

  tick(run) {
    const now = performance.now();
    if (run.lastFrame ? now - run.lastFrame > 6000 : now - run.started > 10000) {
      if (run.auto && !run.lastFrame) { void this.autoUnavailable(run); return; }
      this.stop(run.lastFrame
        ? 'Video stopped. Check the goggles and Wi-Fi, then reconnect.'
        : run.format
          ? 'No decodable video. Check that the goggles show a live image.'
          : run.direct ? DIRECT_HELP : 'No Screen Cast reply. Check the bridge, goggles address, Wi-Fi and Screen Cast.');
      return;
    }
    if (!run.format) return;
    const seconds = (now - run.sampled) / 1000;
    const bitrate = run.bytes * 8 / 1e6 / seconds;
    run.peak = Math.max(run.peak, bitrate);
    this.metrics = {
      fps: run.frames / seconds, dropped: run.skipped + (run.reportedDrops ?? 0),
      gogglesStats: run.reportedDrops !== undefined, bitrate, peak: run.peak
    };
    run.frames = run.bytes = 0;
    run.sampled = now;
    this.onChange(this);
  }

  async read(run, token) {
    const signal = run.controller.signal;
    let reader;
    try {
      const response = await bridgeRequest('/v1/stream?' + new URLSearchParams({ address: this.address }), token, signal);
      this.status = 'Waiting for Screen Cast v5…';
      this.onChange(this);
      const value = response.headers.get('X-Cast-Nonce');
      const nonce = Number(value);
      if (!value || !/^[0-9]{1,10}$/.test(value) || nonce < 1 || nonce > 0xffffffff || !response.body)
        throw new Error('Invalid bridge stream: missing response body or nonce.');
      reader = response.body.getReader();
      const wire = new Wire(nonce);
      while (!signal.aborted) {
        const { value: bytes, done } = await reader.read();
        if (signal.aborted) return;
        if (done) throw new Error('The Screen Cast stream closed.');
        this.consume(run, wire, bytes);
      }
    } catch (error) {
      if (this.run === run) this.stop(error.message || 'Screen Cast connection failed.');
    } finally {
      if (reader) {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  }

  consume(run, wire, bytes) {
    for (const message of wire.read(bytes)) {
      if (run.controller.signal.aborted) return;
      switch (message.type) {
        case 'info': {
          const previous = run.format;
          if (previous && (previous.width !== message.width || previous.height !== message.height || previous.fps !== message.fps))
            this.closeDecoder(run);
          run.format = message;
          if (!run.lastFrame) {
            this.status = 'Waiting for an H.264 keyframe…';
            this.onChange(this);
          }
          break;
        }
        case 'frame': this.decode(run, message); break;
        case 'stats': run.reportedDrops = message.dropped; break;
        case 'end': throw new Error(message.reason ? 'Screen Cast ended: ' + message.reason : 'The goggles ended Screen Cast.');
      }
    }
  }

  decode(run, { sequence, data }) {
    run.bytes += data.length;
    if (run.sequence !== undefined && ((run.sequence + 1) >>> 0) !== sequence) this.closeDecoder(run);
    run.sequence = sequence;
    const nals = annexB(data);
    let idr = false, picture = false;
    for (const nalu of nals) {
      const type = nalu[0] & 31;
      if (type === 7 && !same(run.sps, nalu)) {
        if (nalu.length > 65_536) throw new Error('Invalid H.264 sequence parameters.');
        run.sps = nalu.slice();
        this.closeDecoder(run);
      }
      if (type === 8 && !same(run.pps, nalu)) {
        if (nalu.length > 65_536) throw new Error('Invalid H.264 picture parameters.');
        run.pps = nalu.slice();
        this.closeDecoder(run);
      }
      picture ||= type === 1 || type === 5;
      idr ||= type === 5;
    }
    if (!picture) return;
    // Keep the preview current. After throwing away queued frames, wait for an IDR.
    if (run.decoder?.decodeQueueSize >= 8) {
      run.skipped += run.decoder.decodeQueueSize;
      this.closeDecoder(run);
    }
    if (!run.decoder) {
      if (!idr || !run.sps || !run.pps) { run.skipped++; return; }
      const decoder = new VideoDecoder({
        error: () => {
          if (this.run === run && run.decoder === decoder)
            this.stop('This browser could not decode the goggles’ H.264 stream. Try current Chrome or Edge and reconnect.');
        },
        output: frame => {
          try {
            if (this.run !== run || run.decoder !== decoder) return;
            run.frames++;
            run.lastFrame = performance.now();
            const { width, height, fps } = run.format;
            const label = width + ' × ' + height + ' · ' + fps + ' fps';
            if (this.status !== label) {
              this.status = label;
              this.onChange(this);
            }
            this.onFrame(this, frame);
          } catch {
            this.stop('The browser could not draw the decoded video.');
          } finally { frame.close(); }
        }
      });
      run.decoder = decoder;
      try {
        decoder.configure({ codec: avcCodec(run.sps), optimizeForLatency: true });
      } catch {
        throw new Error('The browser does not support this H.264 configuration.');
      }
    }
    run.decoder.decode(new EncodedVideoChunk({
      type: idr ? 'key' : 'delta',
      timestamp: Math.round(run.frameIndex++ * 1e6 / run.format.fps),
      data: idr ? keyAccessUnit(run.sps, run.pps, nals) : data
    }));
  }
}
