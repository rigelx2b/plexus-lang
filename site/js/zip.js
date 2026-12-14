// Minimal zip reader and writer for jars and resource packs. No dependencies: inflate and deflate come from the
// platform's DecompressionStream / CompressionStream ('deflate-raw'), which browsers and Node 22 both have.

const td = new TextDecoder();
const te = new TextEncoder();

async function readSlice(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function u16(b, o) {
  return b[o] | (b[o + 1] << 8);
}
function u32(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
function u64(b, o) {
  return u32(b, o) + u32(b, o + 4) * 2 ** 32;
}

export class ZipError extends Error {}

/**
 * Opens a zip (a File, Blob or Uint8Array) and lists its entries from the central directory.
 * Returns { entries: Map<name, entry>, read(entry) => Promise<Uint8Array> }.
 */
export async function openZip(source) {
  const blob = source instanceof Blob ? source : new Blob([source]);
  const size = blob.size;
  if (size < 22) throw new ZipError('not a zip file (too small)');
  // End of central directory: in the last 22 bytes plus a comment of up to 65535 bytes.
  const tailStart = Math.max(0, size - 22 - 65535);
  const tail = await readSlice(blob, tailStart, size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('not a zip file (no end record)');
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  // Zip64: the locator sits just before the end record.
  if ((cdOffset === 0xffffffff || count === 0xffff) && eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) {
    const z64Offset = u64(tail, eocd - 20 + 8);
    const z64 = await readSlice(blob, z64Offset, z64Offset + 56);
    if (u32(z64, 0) !== 0x06064b50) throw new ZipError('broken zip64 record');
    count = u64(z64, 32);
    cdSize = u64(z64, 40);
    cdOffset = u64(z64, 48);
  }
  if (cdOffset + cdSize > size) throw new ZipError('broken central directory');
  const cd = await readSlice(blob, cdOffset, cdOffset + cdSize);
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) throw new ZipError('broken central directory entry');
    const method = u16(cd, p + 10);
    let compSize = u32(cd, p + 20);
    let rawSize = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let localOffset = u32(cd, p + 42);
    const name = td.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // Zip64 extra field carries the real sizes and offset.
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = u16(cd, x);
      const len = u16(cd, x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (rawSize === 0xffffffff) (rawSize = u64(cd, q)), (q += 8);
        if (compSize === 0xffffffff) (compSize = u64(cd, q)), (q += 8);
        if (localOffset === 0xffffffff) localOffset = u64(cd, q);
      }
      x += 4 + len;
    }
    if (!name.endsWith('/')) entries.set(name, { name, method, compSize, rawSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }

  async function read(entry) {
    const head = await readSlice(blob, entry.localOffset, entry.localOffset + 30);
    if (u32(head, 0) !== 0x04034b50) throw new ZipError(`broken local header: ${entry.name}`);
    const start = entry.localOffset + 30 + u16(head, 26) + u16(head, 28);
    const data = await readSlice(blob, start, start + entry.compSize);
    if (entry.method === 0) return data;
    if (entry.method === 8) return inflateRaw(data);
    throw new ZipError(`unsupported compression ${entry.method}: ${entry.name}`);
  }

  return { entries, read, readText: async (e) => td.decode(await read(e)) };
}

async function pipe(data, stream) {
  const out = new Blob([data]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export function inflateRaw(data) {
  return pipe(data, new DecompressionStream('deflate-raw'));
}

export function deflateRaw(data) {
  return pipe(data, new CompressionStream('deflate-raw'));
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Writes a zip. files: [{ name, data: Uint8Array | string }]. Returns a Blob.
 * Entries are deflated; names are UTF-8 (flag bit 11).
 */
export async function writeZip(files, { date = new Date() } = {}) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const raw = typeof f.data === 'string' ? te.encode(f.data) : f.data;
    const comp = await deflateRaw(raw);
    const name = te.encode(f.name);
    const crc = crc32(raw);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 8, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, comp.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, comp);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 8, true);
    c.setUint16(12, dosTime, true);
    c.setUint16(14, dosDate, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, comp.length, true);
    c.setUint32(24, raw.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = central.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
