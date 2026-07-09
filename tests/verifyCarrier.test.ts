import { describe, it, expect } from 'vitest';
import { appendVcAttachment } from '../src/pdf/appendAttachment.js';
import { checkCarrier, digestHex, isPdf } from '../src/pdf/verifyCarrier.js';
import { makeBasePdf } from './appendAttachment.test.js';

async function makeGoodFile() {
  const base = await makeBasePdf();
  const vc = {
    '@context': ['https://www.w3.org/ns/credentials/v2'],
    type: ['VerifiableCredential'],
    credentialSubject: { recipientName: 'Jane' },
    pdfBinding: { digest: await digestHex(base), byteLength: base.length },
  };
  const raw = new TextEncoder().encode(JSON.stringify(vc, null, 2));
  return { file: await appendVcAttachment(base, raw), base, raw };
}

describe('checkCarrier', () => {
  it('passes an honest file', async () => {
    const { file, base } = await makeGoodFile();
    const r = await checkCarrier(file);
    expect(r.hasCredential).toBe(true);
    expect(r.visualLayerIntact).toBe(true);
    expect(r.modifiedAfterSigning).toBe(false);
    expect(Buffer.from(r.baseBytes!).equals(Buffer.from(base))).toBe(true);
  });

  it('detects a tampered visual layer (flipped byte in prefix)', async () => {
    const { file } = await makeGoodFile();
    const tampered = file.slice();
    tampered[200] ^= 0xff; // inside base content, away from header/xref
    const r = await checkCarrier(tampered);
    expect(r.hasCredential).toBe(true);
    expect(r.visualLayerIntact).toBe(false);
  });

  it('detects content appended after signing', async () => {
    const { file } = await makeGoodFile();
    const junk = new TextEncoder().encode('\n% overlay attack\nstartxref\n0\n%%EOF\n');
    const withJunk = new Uint8Array(file.length + junk.length);
    withJunk.set(file, 0);
    withJunk.set(junk, file.length);
    const r = await checkCarrier(withJunk);
    expect(r.visualLayerIntact).toBe(true); // prefix untouched…
    expect(r.modifiedAfterSigning).toBe(true); // …but the file has grown
  });

  it('reports a credential without pdfBinding', async () => {
    const base = await makeBasePdf();
    const raw = new TextEncoder().encode(JSON.stringify({ type: ['VerifiableCredential'] }));
    const r = await checkCarrier(await appendVcAttachment(base, raw));
    expect(r.hasCredential).toBe(true);
    expect(r.error).toBe('NO_PDF_BINDING');
  });

  it('reports a plain PDF as credential-less', async () => {
    const r = await checkCarrier(await makeBasePdf());
    expect(r.hasCredential).toBe(false);
  });

  it('isPdf distinguishes PDF bytes from JSON bytes', async () => {
    expect(isPdf(await makeBasePdf())).toBe(true);
    expect(isPdf(new TextEncoder().encode('{"a":1}'))).toBe(false);
  });
});
