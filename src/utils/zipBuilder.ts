import zlib from 'zlib';

export interface ZipInputFile {
  name: string;
  content: Buffer | string;
}

// Precompute IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosTimestamp(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Builds a standard PKZIP 2.0 archive buffer (Windows Explorer & unzip compatible)
 * using Node's built-in zlib deflate with UTF-8 filename flags.
 */
export function createZipBuffer(files: ZipInputFile[], modifiedAt = new Date()): Buffer {
  const { dosTime, dosDate } = getDosTimestamp(modifiedAt);
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let totalEntries = 0;
  const emittedDirs = new Set<string>();

  const pushEntry = (safeName: string, rawBuf: Buffer, isDir: boolean) => {
    const nameBuf = Buffer.from(safeName, 'utf8');
    const checksum = isDir ? 0 : crc32(rawBuf);
    const deflated = isDir ? Buffer.alloc(0) : zlib.deflateRawSync(rawBuf, { level: 6 });

    // Use deflate when smaller, otherwise store uncompressed
    const useDeflate = !isDir && deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payloadBuf = useDeflate ? deflated : rawBuf;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local header signature
    localHeader.writeUInt16LE(20, 4); // Version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payloadBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, payloadBuf);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by (MS-DOS/FAT, 2.0)
    centralHeader.writeUInt16LE(20, 6); // Version needed (2.0)
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payloadBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk start
    centralHeader.writeUInt16LE(0, 36); // Internal attributes
    // MS-DOS external file attributes: 0x10 for directories, 0x20 (archive) for files
    centralHeader.writeUInt32LE(isDir ? 0x10 : 0x20, 38);
    centralHeader.writeUInt32LE(offset, 42); // Local header relative offset

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payloadBuf.length;
    totalEntries++;
  };

  for (const file of files) {
    // Normalize zip internal path separators to forward slashes and strip any leading slash
    const safeName = file.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!safeName || safeName.includes('..') || safeName.endsWith('/')) {
      throw new Error(`Invalid ZIP entry path: ${file.name}`);
    }

    // Emit parent directory records so Windows Explorer and 7-Zip always show folders cleanly
    const segments = safeName.split('/');
    let dirPrefix = '';
    for (let i = 0; i < segments.length - 1; i++) {
      dirPrefix += segments[i] + '/';
      if (!emittedDirs.has(dirPrefix)) {
        emittedDirs.add(dirPrefix);
        pushEntry(dirPrefix, Buffer.alloc(0), true);
      }
    }

    const rawBuf = Buffer.isBuffer(file.content)
      ? file.content
      : Buffer.from(file.content, 'utf8');

    pushEntry(safeName, rawBuf, false);
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Disk number
  eocd.writeUInt16LE(0, 6); // Disk with CD
  eocd.writeUInt16LE(totalEntries, 8); // Entries on disk
  eocd.writeUInt16LE(totalEntries, 10); // Total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // CD size
  eocd.writeUInt32LE(offset, 16); // CD offset
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}
