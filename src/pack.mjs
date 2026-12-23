// Архив без сжатия. Нужен, чтобы отдать процесс одним файлом и не раздваивать его внутри хранилища.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc = (data) => {
  let c = 0xffffffff;
  for (const b of data) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

// files: [путь, строка или байты]
export function zip(files, when = new Date()) {
  const enc = new TextEncoder();
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const head = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    let at = 0;
    for (const [bytes, value] of fields) {
      if (bytes === 2) v.setUint16(at, value, true);
      else v.setUint32(at, value, true);
      at += bytes;
    }
    return new Uint8Array(v.buffer);
  };
  const out = [];
  const list = [];
  let at = 0;
  for (const [path, content] of files) {
    const name = enc.encode(path.normalize("NFC"));
    const data = typeof content === "string" ? enc.encode(content) : new Uint8Array(content);
    // 0x800: имена в UTF-8
    const same = [[2, 0x800], [2, 0], [2, time], [2, day], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    list.push(head(46, [[4, 0x02014b50], [2, 20], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name);
    out.push(head(30, [[4, 0x04034b50], [2, 20], ...same]), name, data);
    at += 30 + name.length + data.length;
  }
  const size = list.reduce((n, x) => n + x.length, 0);
  const all = [...out, ...list, head(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])];
  const res = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of all) {
    res.set(x, p);
    p += x.length;
  }
  return res;
}
