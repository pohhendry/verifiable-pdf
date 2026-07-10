// scripts/make-tamper-samples.ts
import { readFileSync, writeFileSync } from 'fs';
import { appendVcAttachment } from '../src/pdf/appendAttachment.js';
import { extractVcAttachment } from '../src/pdf/extractAttachment.js';

// Usage: node --import tsx/esm scripts/make-tamper-samples.ts samples/certificate.pdf
// (certificate.pdf = a freshly issued file saved into samples/)
async function main() {
  const src = process.argv[2] ?? 'samples/certificate.pdf';
  const file = new Uint8Array(readFileSync(src));
  const { raw, vc } = (await extractVcAttachment(file))!;
  const n = (vc as any).pdfBinding.byteLength as number;
  const base = file.slice(0, n);

  // 1. visual tamper: flip a byte inside the signed prefix
  const visual = file.slice();
  visual[Math.floor(n / 2)] ^= 0xff;
  writeFileSync('samples/tampered-visual.pdf', visual);

  // 2. credential tamper: alter the recipient name inside the attachment, re-append
  const editedVc = new TextDecoder().decode(raw).replace(/"recipientName":\s*"([^"]*)"/, '"recipientName": "Impostor McFraud"');
  writeFileSync('samples/tampered-credential.pdf', await appendVcAttachment(base, new TextEncoder().encode(editedVc)));

  // 3. overlay attack: append junk after the signed structure
  const junk = new TextEncoder().encode('\n% overlay incremental update\nstartxref\n0\n%%EOF\n');
  const overlaid = new Uint8Array(file.length + junk.length);
  overlaid.set(file, 0);
  overlaid.set(junk, file.length);
  writeFileSync('samples/tampered-overlay.pdf', overlaid);

  // 4. credential swap: someone else's (here: structurally valid but wrong-digest) credential on this base
  const swapped = JSON.parse(new TextDecoder().decode(raw));
  swapped.pdfBinding = { digest: 'f'.repeat(64), byteLength: n };
  writeFileSync('samples/tampered-swap.pdf', await appendVcAttachment(base, new TextEncoder().encode(JSON.stringify(swapped, null, 2))));

  console.log('Wrote 4 tamper samples to samples/');
}
main();
