/**
 * PhotoCraft live link (fork-only): read one entry from a .pcraft (a zip) without loading the
 * whole file. A .pcraft holds the input image twice and can pass 100 MB; the link only needs
 * manifest.json and composite/preview.png, so this reads the central directory and that entry.
 */
import { promises as fs } from "fs";
import { inflateRawSync } from "zlib";

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

async function readAt(fh: fs.FileHandle, pos: number, len: number): Promise<Buffer> {
  const buf = Buffer.alloc(len);
  const { bytesRead } = await fh.read(buf, 0, len, pos);
  return buf.subarray(0, bytesRead);
}

/** The bytes of `name` in the zip at `file`, or null when the zip has no such entry. Throws on a broken zip. */
export async function readZipEntry(file: string, name: string): Promise<Buffer | null> {
  const fh = await fs.open(file, "r");
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65536 + 22);
    const tail = await readAt(fh, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("not a complete zip (no end record)");
    const count = tail.readUInt16LE(eocd + 10);
    const cenSize = tail.readUInt32LE(eocd + 12);
    const cenOffset = tail.readUInt32LE(eocd + 16);
    if (cenOffset + cenSize > size) throw new Error("not a complete zip (directory past the end)");
    const cen = await readAt(fh, cenOffset, cenSize);
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (cen.readUInt32LE(p) !== CEN_SIG) throw new Error("broken zip directory");
      const method = cen.readUInt16LE(p + 10);
      const compSize = cen.readUInt32LE(p + 20);
      const nameLen = cen.readUInt16LE(p + 28);
      const extraLen = cen.readUInt16LE(p + 30);
      const commentLen = cen.readUInt16LE(p + 32);
      const localOffset = cen.readUInt32LE(p + 42);
      const entryName = cen.toString("utf8", p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;
      if (entryName !== name) continue;
      const loc = await readAt(fh, localOffset, 30);
      if (loc.readUInt32LE(0) !== LOC_SIG) throw new Error("broken zip entry");
      const dataStart = localOffset + 30 + loc.readUInt16LE(26) + loc.readUInt16LE(28);
      const raw = await readAt(fh, dataStart, compSize);
      if (raw.length !== compSize) throw new Error("zip entry cut short");
      if (method === 0) return raw;
      if (method === 8) return inflateRawSync(raw);
      throw new Error(`zip method ${method} is not supported`);
    }
    return null;
  } finally {
    await fh.close();
  }
}
