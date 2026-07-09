import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { appendVcAttachment, findLastStartXref } from '../src/pdf/appendAttachment.js';
import { extractVcAttachment } from '../src/pdf/extractAttachment.js';

export async function makeBasePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  page.drawText('Hello base PDF', { x: 50, y: 350, size: 24 });
  return doc.save({ useObjectStreams: false });
}

const SAMPLE_VC = {
  '@context': ['https://www.w3.org/ns/credentials/v2'],
  type: ['VerifiableCredential'],
  credentialSubject: { recipientName: 'Jane Tan Wei Ling' },
  pdfBinding: { digest: 'deadbeef', byteLength: 12345 },
};

describe('appendVcAttachment', () => {
  it('leaves the base bytes untouched (prefix invariant)', async () => {
    const base = await makeBasePdf();
    const vcBytes = new TextEncoder().encode(JSON.stringify(SAMPLE_VC, null, 2));
    const out = await appendVcAttachment(base, vcBytes);
    expect(out.length).toBeGreaterThan(base.length);
    expect(Buffer.from(out.slice(0, base.length)).equals(Buffer.from(base))).toBe(true);
  });

  it('round-trips: pdfjs extracts a deep-equal credential', async () => {
    const base = await makeBasePdf();
    const vcBytes = new TextEncoder().encode(JSON.stringify(SAMPLE_VC, null, 2));
    const out = await appendVcAttachment(base, vcBytes);
    const extracted = await extractVcAttachment(out);
    expect(extracted).not.toBeNull();
    expect(extracted!.vc).toEqual(SAMPLE_VC);
    expect(Buffer.from(extracted!.raw).equals(Buffer.from(vcBytes))).toBe(true);
  });

  it('produces a PDF that pdf-lib can still parse', async () => {
    const base = await makeBasePdf();
    const out = await appendVcAttachment(base, new TextEncoder().encode('{"a":1}'));
    const reparsed = await PDFDocument.load(out);
    expect(reparsed.getPageCount()).toBe(1);
  });

  it('is deterministic for the same inputs', async () => {
    const base = await makeBasePdf();
    const vcBytes = new TextEncoder().encode(JSON.stringify(SAMPLE_VC));
    const a = await appendVcAttachment(base, vcBytes);
    const b = await appendVcAttachment(base, vcBytes);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('extractVcAttachment returns null for a plain PDF', async () => {
    const base = await makeBasePdf();
    expect(await extractVcAttachment(base)).toBeNull();
  });

  it('findLastStartXref finds the trailing xref offset', async () => {
    const base = await makeBasePdf();
    const off = findLastStartXref(base);
    expect(off).toBeGreaterThan(0);
    expect(new TextDecoder('latin1').decode(base.slice(off, off + 4))).toBe('xref');
  });
});
