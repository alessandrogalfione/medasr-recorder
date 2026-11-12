// A minimal ZIP writer: files stored uncompressed (WAV barely compresses, and
// this needs no library). Pure functions, no browser APIs.

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

/** @param {Uint8Array} bytes */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a ZIP archive.
 * @param {{ name: string, data: Uint8Array }[]} files  Names use `/` for folders.
 * @param {Date} modified  The modification time given to every file.
 * @returns {Uint8Array[]}  The archive in parts, ready for `new Blob(parts)`.
 */
export function zip(files, modified) {
  const encoder = new TextEncoder();
  const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
  const date = ((modified.getFullYear() - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    // The fields the local header and the central directory share.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true); // version needed: 2.0
    common.setUint16(2, 0x0800, true); // flags: the name is UTF-8
    common.setUint16(4, 0, true); // method: stored
    common.setUint16(6, time, true);
    common.setUint16(8, date, true);
    common.setUint32(10, crc32(file.data), true);
    common.setUint32(14, file.data.length, true); // compressed size
    common.setUint32(18, file.data.length, true); // size
    common.setUint16(22, name.length, true);
    common.setUint16(24, 0, true); // no extra field
    const commonBytes = new Uint8Array(common.buffer);

    const local = new Uint8Array(4 + 26 + name.length);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    local.set(commonBytes, 4);
    local.set(name, 30);
    parts.push(local, file.data);

    const entry = new Uint8Array(46 + name.length);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true); // version made by: 2.0
    entry.set(commonBytes, 6);
    // comment length, disk number and file attributes stay 0
    entryView.setUint32(42, offset, true); // where the local header is
    entry.set(name, 46);
    directory.push(entry);

    offset += local.length + file.data.length;
  }
  const directorySize = directory.reduce((n, entry) => n + entry.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); // entries on this disk
  end.setUint16(10, files.length, true); // entries in total
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true); // where the central directory starts
  return [...parts, ...directory, new Uint8Array(end.buffer)];
}
