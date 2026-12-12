/** Newline-delimited JSON framing used on the BLE byte stream. */
export class LineDecoder {
  private buf = '';
  constructor(private readonly maxLine = 4096) {}
  /** Push a decoded text chunk; returns complete lines (without '\n'). */
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line) out.push(line);
    }
    if (this.buf.length > this.maxLine) this.buf = ''; // drop runaway garbage
    return out;
  }
  reset() { this.buf = ''; }
}

/** Splits a message (plus terminating newline) into byte chunks of at most `size`. */
export function chunkMessage(msg: string, size: number): Uint8Array[] {
  if (!Number.isInteger(size) || size < 1) throw new Error('chunk size must be a positive integer');
  const bytes = new TextEncoder().encode(msg.endsWith('\n') ? msg : msg + '\n');
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}
