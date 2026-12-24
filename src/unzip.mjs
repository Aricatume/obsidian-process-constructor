// Чем бывает сжата пачка в Kafka. gzip и zstd умеет Node, snappy и lz4 разбираем сами: оба простые.
import { FlowError } from "./flow.mjs";

const MAX = 64 * 1024 * 1024;
const broken = () => new FlowError("Сжатая пачка событий повреждена.", "ответ");
class Out {
  b = new Uint8Array(1 << 16);
  n = 0;
  room(k) {
    if (this.n + k > MAX) throw broken();
    if (this.n + k <= this.b.length) return;
    const next = new Uint8Array(Math.max(this.b.length * 2, this.n + k));
    next.set(this.b.subarray(0, this.n));
    this.b = next;
  }
  add(part) {
    this.room(part.length);
    this.b.set(part, this.n);
    this.n += part.length;
  }
  copy(back, len) {
    if (back < 1 || back > this.n) throw broken();
    this.room(len);
    for (let i = 0; i < len; i++, this.n++) this.b[this.n] = this.b[this.n - back];
  }
  done = () => this.b.slice(0, this.n);
}
function snappyBlock(b, out) {
  let i = 0;
  while (b[i++] & 128);
  while (i < b.length) {
    const t = b[i++];
    const le = (n) => {
      let v = 0;
      for (let k = 0; k < n; k++) v += b[i++] * 2 ** (8 * k);
      return v;
    };
    if ((t & 3) === 0) {
      let len = t >> 2;
      if (len > 59) len = le(len - 59);
      if (i + len + 1 > b.length) throw broken();
      out.add(b.subarray(i, i + len + 1));
      i += len + 1;
    } else if ((t & 3) === 1) out.copy(((t >> 5) << 8) | b[i++], ((t >> 2) & 7) + 4);
    else out.copy(le((t & 3) === 2 ? 2 : 4), (t >> 2) + 1);
  }
}
function snappy(b) {
  const out = new Out();
  // Обёртка из мира Java: заголовок и куски со своей длиной
  if (b[0] === 0x82 && b[1] === 0x53 && b[2] === 0x4e) {
    const v = new DataView(b.buffer, b.byteOffset, b.length);
    for (let i = 16; i < b.length; ) {
      const n = v.getInt32(i);
      snappyBlock(b.subarray(i + 4, i + 4 + n), out);
      i += 4 + n;
    }
  } else snappyBlock(b, out);
  return out.done();
}
function lz4(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  if (v.getUint32(0, true) !== 0x184d2204) throw broken();
  const flags = b[4], out = new Out();
  let i = 7 + (flags & 8 ? 8 : 0) + (flags & 1 ? 4 : 0);
  for (;;) {
    const head = v.getUint32(i, true);
    i += 4;
    if (!head) return out.done();
    const end = i + (head & 0x7fffffff);
    if (head >>> 31) out.add(b.subarray(i, end));
    else while (i < end) {
      const t = b[i++];
      const more = (n) => {
        if (n === 15) for (let x = 255; x === 255; ) n += x = b[i++];
        return n;
      };
      const lit = more(t >> 4);
      out.add(b.subarray(i, i + lit));
      i += lit;
      if (i >= end) break;
      const back = b[i] | (b[i + 1] << 8);
      i += 2;
      out.copy(back, more(t & 15) + 4);
    }
    i = end + (flags & 16 ? 4 : 0);
  }
}
export function unzip(kind, bytes, zlib) {
  try {
    if (kind === 0) return bytes;
    if (kind === 1) return new Uint8Array(zlib.gunzipSync(bytes, { maxOutputLength: MAX }));
    if (kind === 2) return snappy(bytes);
    if (kind === 3) return lz4(bytes);
    if (kind === 4 && zlib.zstdDecompressSync) return new Uint8Array(zlib.zstdDecompressSync(bytes, { maxOutputLength: MAX }));
  } catch {
    throw broken();
  }
  throw new FlowError("События сжаты способом zstd, эта версия Obsidian его не знает. Обновите Obsidian: скачайте установщик заново с obsidian.md.", "ответ");
}
