const DEFAULT_PORT = 47800;

export function endpoint(value) {
  const match = /^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})(?::([0-9]{1,5}))?$/.exec(value.trim());
  if (!match) return null;
  const octets = match.slice(1, 5).map(Number);
  const [a, b] = octets;
  const port = match[5] === undefined ? DEFAULT_PORT : Number(match[5]);
  if (octets.some(x => x > 255) || port < 1 || port > 65535) return null;
  if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) return null;
  return octets.join('.') + (port === DEFAULT_PORT ? '' : ':' + port);
}

// What the local bridge may be asked for: also 127.0.0.1, where `adb forward` puts goggles without
// Wi-Fi for mods (Goggles N3). The bridge refuses it unless started with -adb-forward for that port.
export function bridgeAddress(value) {
  const match = /^127\.0\.0\.1(:[0-9]{1,5})?$/.exec(value.trim());
  if (!match) return endpoint(value);
  const port = match[1] === undefined ? DEFAULT_PORT : Number(match[1].slice(1));
  if (port < 1 || port > 65535) return null;
  return '127.0.0.1' + (port === DEFAULT_PORT ? '' : ':' + port);
}

// Experimental direct endpoint: keep the original TCP default untouched and require an
// explicitly entered port rather than assuming a deployed WebSocket listener exists.
export function directAddress(value) {
  const clean = endpoint(value);
  if (!clean || !/:\d+$/.test(value.trim())) return null;
  return clean.includes(':') ? clean : clean + ':' + DEFAULT_PORT;
}

// Candidate port for the experimental simulator, not a released goggles protocol.
export const AUTO_WS_PORT = 47803;
export function autoHost(value) {
  const clean = value.trim().toLowerCase();
  if (clean.includes(':')) return null;
  const ip = endpoint(clean);
  if (ip) return ip;
  // Only an explicitly named single-label mDNS host. No ordinary public DNS names or URLs.
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(clean) ? clean : null;
}

const INFO = 0x494e464f, FRAM = 0x4652414d, STAT = 0x53544154, DONE = 0x444f4e45;
const text = new TextDecoder();
const MAX_RECORD = 8_388_608;
const read32 = (bytes, i) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(i);

export class Wire {
  #nonce;
  #header = new Uint8Array(8);
  #headerSize = 0;
  #skipped = 0;
  #synced = false;
  #body = null;
  #bodySize = 0;

  constructor(nonce) { this.#nonce = nonce; }

  *read(bytes) {
    for (let i = 0; i < bytes.length;) {
      if (this.#body === null) {
        const n = Math.min(8 - this.#headerSize, bytes.length - i);
        this.#header.set(bytes.subarray(i, i + n), this.#headerSize);
        i += n;
        this.#headerSize += n;
        if (this.#headerSize < 8) break;
        const size = read32(this.#header, 0), tag = read32(this.#header, 4);
        if (!this.#synced && (size !== 28 || tag !== INFO)) {
          if (++this.#skipped > 65_536) throw new Error('No Screen Cast v5 INFO found.');
          this.#header.copyWithin(0, 1);
          this.#headerSize = 7;
          continue;
        }
        if (size < 4 || size > MAX_RECORD) throw new Error('Invalid Screen Cast record length.');
        this.#body = new Uint8Array(size - 4);
      }
      const n = Math.min(this.#body.length - this.#bodySize, bytes.length - i);
      this.#body.set(bytes.subarray(i, i + n), this.#bodySize);
      i += n;
      this.#bodySize += n;
      if (this.#bodySize < this.#body.length) break;
      const body = this.#body, tag = read32(this.#header, 4);
      this.#body = null;
      this.#bodySize = this.#headerSize = 0;
      const u32 = n => read32(body, n);
      if (tag === INFO) {
        if (body.length !== 24 || u32(0) !== 5 || u32(20) !== 1)
          throw new Error('The goggles did not advertise Screen Cast v5 H.264.');
        if (u32(4) !== this.#nonce) throw new Error('Screen Cast INFO nonce did not match.');
        const width = u32(8), height = u32(12), fps = u32(16);
        if (width < 16 || width > 4096 || height < 16 || height > 4096 || fps < 1 || fps > 240)
          throw new Error('Invalid H.264 video dimensions or frame rate.');
        this.#synced = true;
        yield { type: 'info', width, height, fps };
      } else if (tag === FRAM && body.length > 12) {
        yield { type: 'frame', sequence: u32(8), data: body.subarray(12) };
      } else if (tag === STAT && body.length >= 52) {
        yield { type: 'stats', dropped: u32(20) };
      } else if (tag === DONE) {
        yield { type: 'end', reason: text.decode(body.subarray(0, 256)) };
      }
    }
  }
}

export function annexB(bytes) {
  const nals = [];
  let start = -1, zeros = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) { zeros++; continue; }
    if (bytes[i] === 1 && zeros >= 2) {
      if (start >= 0 && i - zeros > start) {
        if (nals.length >= 4095) throw new Error('Too many H.264 NAL units in one frame.');
        nals.push(bytes.subarray(start, i - zeros));
      }
      start = i + 1;
    }
    zeros = 0;
  }
  if (start >= 0 && bytes.length - zeros > start) nals.push(bytes.subarray(start, bytes.length - zeros));
  return nals;
}

export function avcCodec(sps) {
  if (sps.length < 4) throw new Error('Invalid H.264 sequence parameters.');
  return 'avc1.' + [...sps.subarray(1, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function cropRegion(w, h, crop) {
  const width = crop ? Math.min(w, h * 4 / 3) : w;
  return { x: (w - width) / 2, y: 0, width, height: h };
}
