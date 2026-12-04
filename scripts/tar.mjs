// A minimal, deterministic tar.gz writer and reader (ustar, regular files only).
// Entries are sorted, owners are zeroed and every file carries the same timestamp, so identical inputs give
// identical archives. System tar is not used because its output depends on the tool, the user and the clock.
import {gunzipSync, gzipSync} from 'node:zlib';

const field = (buffer, offset, length, value) => buffer.write(value, offset, length, 'utf8');
const octal = (value, length) => value.toString(8).padStart(length - 1, '0') + '\0';

function splitName(name) {
  if (Buffer.byteLength(name) <= 100) return ['', name];
  for (let i = name.indexOf('/'); i > 0; i = name.indexOf('/', i + 1)) {
    const prefix = name.slice(0, i), rest = name.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return [prefix, rest];
  }
  throw Error('Path is too long for a ustar archive: ' + name);
}

/** entries: [{name, data: Buffer|string}] → uncompressed tar Buffer. */
export function tar(entries, {mtime = 0} = {}) {
  const names = new Set();
  const blocks = [];
  for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (!entry.name || entry.name.startsWith('/') || entry.name.split('/').includes('..') || names.has(entry.name)) throw Error('Invalid archive path: ' + entry.name);
    names.add(entry.name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const [prefix, name] = splitName(entry.name);
    const header = Buffer.alloc(512);
    field(header, 0, 100, name);
    field(header, 100, 8, octal(0o644, 8));
    field(header, 108, 8, octal(0, 8));
    field(header, 116, 8, octal(0, 8));
    field(header, 124, 12, octal(data.length, 12));
    field(header, 136, 12, octal(mtime, 12));
    header.fill(0x20, 148, 156);
    header[156] = 0x30;
    field(header, 257, 6, 'ustar\0');
    field(header, 263, 2, '00');
    field(header, 345, 155, prefix);
    let sum = 0;
    for (const byte of header) sum += byte;
    field(header, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

export const gzip = buffer => gzipSync(buffer, {level:9});

/** Reads an archive produced by tar() (or any plain ustar): [{name, data}]. */
export function untar(buffer) {
  const raw = buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer;
  const entries = [];
  const text = (offset, length) => raw.toString('utf8', offset, offset + length).replace(/\0.*$/s, '');
  for (let offset = 0; offset + 512 <= raw.length;) {
    const name = text(offset, 100);
    if (!name) break;
    const size = parseInt(text(offset + 124, 12).trim() || '0', 8);
    const prefix = text(offset + 345, 155);
    if (raw[offset + 156] === 0x30 || raw[offset + 156] === 0) entries.push({name:prefix ? `${prefix}/${name}` : name, data:raw.subarray(offset + 512, offset + 512 + size)});
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}
