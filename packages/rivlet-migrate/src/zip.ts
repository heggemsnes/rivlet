/** Reads ZIP archives, as far as dotLottie needs: stored and deflated files, without encryption. */
import { inflateRawSync } from "node:zlib";

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** No animation is this large, but a harmful archive may be. */
const MAX_FILE = 128 * 1024 * 1024;

export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export class Archive {
  private readonly entries = new Map<string, { method: number; size: number; full: number; at: number }>();
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = this.findEnd();
    const count = this.view.getUint16(end + 10, true);
    let at = this.view.getUint32(end + 16, true);
    for (let i = 0; i < count; i++) {
      if (at + 46 > bytes.length || this.view.getUint32(at, true) !== ENTRY) throw new Error("the .lottie archive is damaged: its list of files is broken");
      const [nameSize, extraSize, noteSize] = [28, 30, 32].map((offset) => this.view.getUint16(at + offset, true)) as [number, number, number];
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameSize));
      this.entries.set(name, {
        method: this.view.getUint16(at + 10, true),
        size: this.view.getUint32(at + 20, true),
        full: this.view.getUint32(at + 24, true),
        at: this.view.getUint32(at + 42, true),
      });
      at += 46 + nameSize + extraSize + noteSize;
    }
  }

  /** The end record is last, but for a note of unknown length. */
  private findEnd(): number {
    for (let at = this.bytes.length - 22; at >= Math.max(0, this.bytes.length - 22 - 0xffff); at--) if (this.view.getUint32(at, true) === END) return at;
    throw new Error("the .lottie archive is damaged: it has no end");
  }

  get names(): string[] {
    return [...this.entries.keys()];
  }

  read(name: string): Uint8Array | undefined {
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    if (entry.at + 30 > this.bytes.length || this.view.getUint32(entry.at, true) !== LOCAL) throw new Error(`the .lottie archive is damaged at "${name}"`);
    if (entry.full > MAX_FILE) throw new Error(`"${name}" in the .lottie archive is too large`);
    // The sizes of the name and extras can differ from those in the list.
    const from = entry.at + 30 + this.view.getUint16(entry.at + 26, true) + this.view.getUint16(entry.at + 28, true);
    const data = this.bytes.subarray(from, from + entry.size);
    if (data.length < entry.size) throw new Error(`the .lottie archive is damaged at "${name}"`);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new Error(`"${name}" in the .lottie archive is packed in a way that is not supported (${entry.method})`);
    return inflateRawSync(data, { maxOutputLength: MAX_FILE });
  }

  json(name: string): unknown {
    const data = this.read(name);
    if (!data) return undefined;
    try {
      return JSON.parse(new TextDecoder().decode(data));
    } catch {
      throw new Error(`"${name}" in the .lottie archive is not JSON`);
    }
  }
}
