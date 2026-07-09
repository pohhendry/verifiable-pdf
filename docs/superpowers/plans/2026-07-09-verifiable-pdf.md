# Verifiable PDF Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single `.pdf` file that opens normally in any PDF reader and verifies cryptographically (integrity, status, issuer identity, **and visual-layer integrity**) in a patched trustvc.io verifier.

**Architecture:** Issuer app (React form + Express backend) renders a certificate PDF, hashes its exact bytes into a W3C VC, signs with TrustVC, then appends the signed VC as an embedded attachment via a hand-rolled PDF **incremental update** — so the signature covers the byte prefix that is the entire visible document. A forked trustvc-website verifier detects PDFs at the dropzone, extracts the credential, feeds TrustVC's untouched engine, then hash-checks the prefix and byte-compares a reconstructed suffix to detect any post-signing modification.

**Tech Stack:** TypeScript (ESM), Node 22, Vite + React 19, Express 5, pdf-lib, pdfjs-dist, `@trustvc/trustvc` (signW3C, ecdsa-sd-2023, BitstringStatusList helpers), `@trustvc/w3c-issuer` (keygen), Zod 4, Vitest, GitHub Pages for `did:web` + status list hosting.

**Spec:** `docs/superpowers/specs/2026-07-09-verifiable-pdf-design.md` — read it before starting any task.

## Global Constraints

- Node **22.x** (`nvm use 22`); package manager **npm**; issuer repo root: `/Users/dryhen/projects/verifiable-pdf`.
- `"type": "module"` ESM project; `@trustvc/*` MUST be loaded via `createRequire` (its ESM dist has broken transitive deps): `const { signW3C } = _require('@trustvc/trustvc')`.
- Crypto suite everywhere: `'ecdsa-sd-2023'`. Issuer DID: `did:web:vpdf.hendrypoh.com`, key id `did:web:vpdf.hendrypoh.com#key-1`.
- Attachment filename, exact literal everywhere: `trustvc-credential.json`.
- Base PDF MUST be saved with `doc.save({ useObjectStreams: false })` (classic xref table; the appender and reconstruction check depend on it).
- Status list URL: `https://vpdf.hendrypoh.com/status/1.json` (statusPurpose `revocation`, list length 131072).
- Notice wording, verbatim (only `${verifierUrl}` and `${certificateId}` substituted): `Digitally verifiable document. Viewing or printing this PDF does not verify it. To check authenticity, drop this file into the verifier at ${verifierUrl}. Certificate ID: ${certificateId}`
- `keys/keypair.json` is NEVER committed (gitignored). `keys/did.json` and everything under `hosting/` IS committed.
- Verifier fork lives at `/Users/dryhen/Git/trustvc-website` (separate repo; not part of this git tree).
- TrustVC verification logic is NEVER modified — all fork changes are edge/UI only.

---

### Task 1: Scaffold issuer project

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `tests/sanity.test.ts`

**Interfaces:**
- Produces: a repo where `npm test` runs Vitest and `npx tsc --noEmit` type-checks. All later tasks assume these deps are installed.

- [ ] **Step 1: Init npm project and install dependencies**

```bash
cd /Users/dryhen/projects/verifiable-pdf
npm init -y
npm pkg set type=module name=verifiable-pdf version=0.1.0
npm install pdf-lib pdfjs-dist express zod
npm install -D typescript tsx vitest @types/express @types/node supertest @types/supertest
npm install @trustvc/trustvc @trustvc/w3c-issuer
npm pkg set scripts.test=vitest scripts.typecheck="tsc --noEmit"
```

Expected: installs succeed on Node 22 (`node --version` → v22.x).

- [ ] **Step 2: Write tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM"]
  },
  "include": ["src", "server", "scripts", "tests"]
}
```

- [ ] **Step 3: Write vitest.config.ts and .gitignore**

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
  },
});
```

```gitignore
node_modules/
dist/
keys/keypair.json
keys/issuance-counter.json
samples/
.env
.superpowers/
```

- [ ] **Step 4: Write sanity test and run it**

```typescript
// tests/sanity.test.ts
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';

describe('toolchain sanity', () => {
  it('pdf-lib creates a document', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([600, 400]);
    const bytes = await doc.save({ useObjectStreams: false });
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-');
  });
});
```

Run: `npm test -- --run`
Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "chore: scaffold issuer project (TS, vitest, pdf-lib, trustvc)"
```

---

### Task 2: The spike — incremental-update appender + attachment extractor

This is the only genuinely novel component; everything else waits on it. It appends a signed VC to a PDF **without touching any existing byte**, and extracts it back.

**Files:**
- Create: `src/pdf/appendAttachment.ts`
- Create: `src/pdf/extractAttachment.ts`
- Test: `tests/appendAttachment.test.ts`

**Interfaces:**
- Produces:
  - `appendVcAttachment(basePdf: Uint8Array, vcBytes: Uint8Array): Promise<Uint8Array>` — deterministic for a given input pair (no timestamps/randomness); throws if base has no classic trailing xref or already has a `/Names` catalog entry.
  - `findLastStartXref(bytes: Uint8Array): number`
  - `ATTACHMENT_NAME = 'trustvc-credential.json'` (exported const)
  - `extractVcAttachment(bytes: Uint8Array): Promise<{ vc: unknown; raw: Uint8Array } | null>` — `null` when no credential attachment; throws `Error('EMBEDDED_CREDENTIAL_CORRUPTED')` when present but not JSON.

- [ ] **Step 1: Write the failing round-trip test**

```typescript
// tests/appendAttachment.test.ts
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { appendVcAttachment, findLastStartXref } from '../src/pdf/appendAttachment';
import { extractVcAttachment } from '../src/pdf/extractAttachment';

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --run tests/appendAttachment.test.ts`
Expected: FAIL — cannot resolve `../src/pdf/appendAttachment`.

- [ ] **Step 3: Implement the appender**

```typescript
// src/pdf/appendAttachment.ts
import { PDFDocument, PDFDict, PDFName, PDFRef } from 'pdf-lib';

export const ATTACHMENT_NAME = 'trustvc-credential.json';

/** Offset of the last cross-reference section, read from the trailing `startxref`. */
export function findLastStartXref(bytes: Uint8Array): number {
  const tail = new TextDecoder('latin1').decode(bytes.slice(Math.max(0, bytes.length - 2048)));
  const idx = tail.lastIndexOf('startxref');
  if (idx === -1) throw new Error('startxref not found — not a valid PDF tail');
  const m = /startxref\s+(\d+)/.exec(tail.slice(idx));
  if (!m) throw new Error('malformed startxref');
  return Number(m[1]);
}

function buildXrefSection(offsets: Map<number, number>): string {
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const n of nums) {
    const last = runs[runs.length - 1];
    if (last && n === last[last.length - 1] + 1) last.push(n);
    else runs.push([n]);
  }
  let out = 'xref\n';
  for (const run of runs) {
    out += `${run[0]} ${run.length}\n`;
    for (const n of run) out += `${String(offsets.get(n)!).padStart(10, '0')} 00000 n \n`;
  }
  return out;
}

/**
 * Appends `vcBytes` as an embedded file (ATTACHMENT_NAME) via a PDF incremental
 * update. Bytes 0..basePdf.length-1 of the result are byte-identical to basePdf.
 * Deterministic: same inputs → same output (the reconstruction check relies on it).
 * Requires a base with a classic xref table (save({useObjectStreams:false}))
 * and no existing /Names catalog entry — both true for our renderer's output.
 */
export async function appendVcAttachment(basePdf: Uint8Array, vcBytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(basePdf, { updateMetadata: false });
  const rootRef = doc.context.trailerInfo.Root as PDFRef;
  const catalog = doc.context.lookup(rootRef, PDFDict);
  if (catalog.has(PDFName.of('Names'))) {
    throw new Error('base PDF already has a /Names entry — appender assumes none');
  }
  const largest = doc.context.largestObjectNumber;
  const prevStartXref = findLastStartXref(basePdf);

  const n1 = largest + 1; // EmbeddedFile stream
  const n2 = largest + 2; // Filespec
  const n3 = largest + 3; // EmbeddedFiles name tree
  const catalogNum = rootRef.objectNumber;

  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let cursor = basePdf.length;
  const push = (s: string | Uint8Array) => {
    const b = typeof s === 'string' ? enc.encode(s) : s;
    parts.push(b);
    cursor += b.length;
  };
  const offsets = new Map<number, number>();

  push('\n');
  offsets.set(n1, cursor);
  push(`${n1} 0 obj\n<< /Type /EmbeddedFile /Subtype /application#2Fjson /Length ${vcBytes.length} >>\nstream\n`);
  push(vcBytes);
  push('\nendstream\nendobj\n');

  offsets.set(n2, cursor);
  push(
    `${n2} 0 obj\n<< /Type /Filespec /F (${ATTACHMENT_NAME}) /UF (${ATTACHMENT_NAME}) ` +
      `/EF << /F ${n1} 0 R >> >>\nendobj\n`,
  );

  offsets.set(n3, cursor);
  push(`${n3} 0 obj\n<< /Names [ (${ATTACHMENT_NAME}) ${n2} 0 R ] >>\nendobj\n`);

  // Redefine the catalog: original entries + /Names pointing at our tree.
  const entries: string[] = [];
  for (const [key, value] of catalog.entries()) {
    entries.push(`${key.toString()} ${value.toString()}`);
  }
  entries.push(`/Names << /EmbeddedFiles ${n3} 0 R >>`);
  offsets.set(catalogNum, cursor);
  push(`${catalogNum} 0 obj\n<< ${entries.join(' ')} >>\nendobj\n`);

  const xrefOffset = cursor;
  push(buildXrefSection(offsets));
  push(`trailer\n<< /Size ${n3 + 1} /Root ${catalogNum} 0 R /Prev ${prevStartXref} >>\n`);
  push(`startxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(cursor);
  out.set(basePdf, 0);
  let at = basePdf.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
```

- [ ] **Step 4: Implement the extractor**

```typescript
// src/pdf/extractAttachment.ts
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ATTACHMENT_NAME } from './appendAttachment.js';

/**
 * Extracts the embedded credential. Returns null if the PDF carries none.
 * Throws Error('EMBEDDED_CREDENTIAL_CORRUPTED') if present but not valid JSON.
 */
export async function extractVcAttachment(
  bytes: Uint8Array,
): Promise<{ vc: unknown; raw: Uint8Array } | null> {
  // pdfjs detaches the buffer it is given — always hand it a copy.
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const attachments = (await doc.getAttachments()) as Record<
      string,
      { filename: string; content: Uint8Array }
    > | null;
    if (!attachments) return null;
    const entry = Object.values(attachments).find((a) => a.filename === ATTACHMENT_NAME);
    if (!entry) return null;
    const raw = new Uint8Array(entry.content);
    try {
      return { vc: JSON.parse(new TextDecoder().decode(raw)), raw };
    } catch {
      throw new Error('EMBEDDED_CREDENTIAL_CORRUPTED');
    }
  } finally {
    await doc.destroy();
  }
}
```

Note: if the pdfjs import fails at runtime, check the installed major version — v4/v5 export `pdfjs-dist/legacy/build/pdf.mjs`; adjust the specifier to what `node_modules/pdfjs-dist/package.json` `exports` lists. Do not add a worker in Node — the legacy build uses a fake worker automatically.

- [ ] **Step 5: Run tests until green**

Run: `npm test -- --run tests/appendAttachment.test.ts`
Expected: 6 passed. If the reparse test fails, dump the appended tail (`new TextDecoder('latin1').decode(out.slice(base.length))`) and inspect the xref offsets — the most common bug is an off-by-one in the 20-byte xref entry format (`10-digit offset + space + 00000 + space + n + space + \n`).

- [ ] **Step 6: Manual viewer smoke check**

```bash
mkdir -p samples
npx tsx -e "
import { PDFDocument } from 'pdf-lib';
import { appendVcAttachment } from './src/pdf/appendAttachment.js';
import { writeFileSync } from 'fs';
const doc = await PDFDocument.create();
doc.addPage([600, 400]).drawText('Spike smoke test', { x: 50, y: 350, size: 24 });
const base = await doc.save({ useObjectStreams: false });
const out = await appendVcAttachment(base, new TextEncoder().encode('{\"spike\":true}'));
writeFileSync('samples/spike.pdf', out);
console.log('wrote samples/spike.pdf', out.length, 'bytes');
"
open samples/spike.pdf   # macOS Preview must render it without complaint
```

Expected: Preview opens and renders the page. Also open it in Chrome (`open -a 'Google Chrome' samples/spike.pdf`). If either viewer reports a damaged file, STOP — the spike has failed acceptance; investigate before proceeding (fallback per spec §12: mupdf.js).

- [ ] **Step 7: Commit**

```bash
git add src/pdf tests/appendAttachment.test.ts
git commit -m "feat: incremental-update appender + pdfjs attachment extractor (spike passes)"
```

---

### Task 3: Carrier verification core

The shared logic both the issuer self-check and the verifier fork use: prefix hash + suffix reconstruction.

**Files:**
- Create: `src/pdf/verifyCarrier.ts`
- Test: `tests/verifyCarrier.test.ts`

**Interfaces:**
- Consumes: `appendVcAttachment`, `extractVcAttachment`, `ATTACHMENT_NAME` (Task 2).
- Produces:
  - `digestHex(bytes: Uint8Array): Promise<string>` — lowercase hex SHA-256 via WebCrypto (works in Node 22 and browsers).
  - `isPdf(bytes: Uint8Array): boolean` — `%PDF-` magic check.
  - `checkCarrier(fileBytes: Uint8Array): Promise<CarrierCheck>` with:

```typescript
export interface CarrierCheck {
  hasCredential: boolean;          // attachment present
  vc?: any;                        // parsed credential
  raw?: Uint8Array;                // exact attachment bytes
  baseBytes?: Uint8Array;          // fileBytes.slice(0, byteLength) — the signed view
  visualLayerIntact?: boolean;     // sha256(baseBytes) === vc.pdfBinding.digest
  modifiedAfterSigning?: boolean;  // file !== appendVcAttachment(baseBytes, raw)
  error?: 'EMBEDDED_CREDENTIAL_CORRUPTED' | 'NO_PDF_BINDING' | 'BAD_BYTE_LENGTH';
}
```

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/verifyCarrier.test.ts
import { describe, it, expect } from 'vitest';
import { appendVcAttachment } from '../src/pdf/appendAttachment';
import { checkCarrier, digestHex, isPdf } from '../src/pdf/verifyCarrier';
import { makeBasePdf } from './appendAttachment.test';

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
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- --run tests/verifyCarrier.test.ts`
Expected: FAIL — cannot resolve `../src/pdf/verifyCarrier`.

- [ ] **Step 3: Implement**

```typescript
// src/pdf/verifyCarrier.ts
import { appendVcAttachment } from './appendAttachment.js';
import { extractVcAttachment } from './extractAttachment.js';

export interface CarrierCheck {
  hasCredential: boolean;
  vc?: any;
  raw?: Uint8Array;
  baseBytes?: Uint8Array;
  visualLayerIntact?: boolean;
  modifiedAfterSigning?: boolean;
  error?: 'EMBEDDED_CREDENTIAL_CORRUPTED' | 'NO_PDF_BINDING' | 'BAD_BYTE_LENGTH';
}

export async function digestHex(bytes: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function isPdf(bytes: Uint8Array): boolean {
  // %PDF-
  return (
    bytes.length > 5 &&
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
    bytes[3] === 0x46 && bytes[4] === 0x2d
  );
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export async function checkCarrier(fileBytes: Uint8Array): Promise<CarrierCheck> {
  let extraction;
  try {
    extraction = await extractVcAttachment(fileBytes);
  } catch (err) {
    if (err instanceof Error && err.message === 'EMBEDDED_CREDENTIAL_CORRUPTED') {
      return { hasCredential: true, error: 'EMBEDDED_CREDENTIAL_CORRUPTED' };
    }
    throw err;
  }
  if (!extraction) return { hasCredential: false };

  const { vc, raw } = extraction as { vc: any; raw: Uint8Array };
  const binding = vc?.pdfBinding;
  if (!binding?.digest || typeof binding.byteLength !== 'number') {
    return { hasCredential: true, vc, raw, error: 'NO_PDF_BINDING' };
  }
  const n = binding.byteLength;
  if (n <= 0 || n >= fileBytes.length) {
    return { hasCredential: true, vc, raw, visualLayerIntact: false, error: 'BAD_BYTE_LENGTH' };
  }

  const baseBytes = fileBytes.slice(0, n);
  const visualLayerIntact = (await digestHex(baseBytes)) === binding.digest;

  // Reconstruction check: the whole file must equal signed-prefix + exactly our
  // one credential-attachment update. Anything else was added after signing.
  let modifiedAfterSigning = false;
  if (visualLayerIntact) {
    const expected = await appendVcAttachment(baseBytes, raw);
    modifiedAfterSigning = !bytesEqual(expected, fileBytes);
  }
  return { hasCredential: true, vc, raw, baseBytes, visualLayerIntact, modifiedAfterSigning };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `npm test -- --run tests/verifyCarrier.test.ts`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add src/pdf/verifyCarrier.ts tests/verifyCarrier.test.ts
git commit -m "feat: carrier verification core — prefix hash + suffix reconstruction"
```

---

### Task 4: Certificate renderer

**Files:**
- Create: `src/pdf/renderCertificate.ts`
- Create: `src/certificateSchema.ts`
- Test: `tests/renderCertificate.test.ts`

**Interfaces:**
- Produces:
  - `CertificateData` (Zod-inferred): `{ recipientName: string; courseTitle: string; completionDate: string /* YYYY-MM-DD */; award?: string; certificateId: string; organisation: string }`
  - `certificateSchema` — Zod schema for the five user-supplied fields (certificateId is added server-side, so it is NOT in the schema).
  - `renderCertificate(data: CertificateData, verifierUrl?: string): Promise<Uint8Array>` — A4 landscape, top-banner notice, saved with `useObjectStreams: false`.

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/renderCertificate.test.ts
import { describe, it, expect } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderCertificate } from '../src/pdf/renderCertificate';
import { certificateSchema } from '../src/certificateSchema';

const DATA = {
  recipientName: 'Jane Tan Wei Ling',
  courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15',
  award: 'Distinction',
  certificateId: 'VPDF-2026-00001',
  organisation: 'Verifiable PDF Demo Institute',
};

async function extractText(bytes: Uint8Array): Promise<string> {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    return content.items.map((i: any) => i.str).join(' ');
  } finally {
    await doc.destroy();
  }
}

describe('renderCertificate', () => {
  it('renders all fields and the verbatim notice', async () => {
    const bytes = await renderCertificate(DATA);
    const text = await extractText(bytes);
    expect(text).toContain('Jane Tan Wei Ling');
    expect(text).toContain('Advanced Digital Trust Engineering');
    expect(text).toContain('VPDF-2026-00001');
    expect(text).toContain('Viewing or printing this PDF does not verify it');
    expect(text).toContain('trustvc.io');
  });

  it('uses a classic xref table (no object streams)', async () => {
    const bytes = await renderCertificate(DATA);
    const tail = new TextDecoder('latin1').decode(bytes.slice(-400));
    expect(tail).toContain('trailer'); // classic table has a trailer keyword
  });

  it('schema rejects a bad date and accepts good data', () => {
    const { certificateId, ...form } = DATA;
    expect(certificateSchema.safeParse(form).success).toBe(true);
    expect(certificateSchema.safeParse({ ...form, completionDate: '15/06/2026' }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- --run tests/renderCertificate.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement schema**

```typescript
// src/certificateSchema.ts
import { z } from 'zod';

export const certificateSchema = z.object({
  recipientName: z.string().min(1).max(120),
  courseTitle: z.string().min(1).max(160),
  completionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  award: z
    .string()
    .max(60)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  organisation: z.string().min(1).max(120),
});

export type CertificateFormData = z.infer<typeof certificateSchema>;
export type CertificateData = CertificateFormData & { certificateId: string };
```

- [ ] **Step 4: Implement renderer**

```typescript
// src/pdf/renderCertificate.ts
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import type { CertificateData } from '../certificateSchema.js';

const W = 841.89; // A4 landscape (pt)
const H = 595.28;
const BANNER_H = 34;

const INK = rgb(0.16, 0.16, 0.16);
const GOLD = rgb(0.54, 0.43, 0.18);
const MUTED = rgb(0.4, 0.4, 0.4);
const BANNER_BG = rgb(0.957, 0.945, 0.91);
const BANNER_LINE = rgb(0.847, 0.812, 0.682);
const BANNER_INK = rgb(0.42, 0.39, 0.31);

function centered(page: ReturnType<PDFDocument['addPage']>, text: string, y: number, font: PDFFont, size: number, color = INK) {
  const x = (W - font.widthOfTextAtSize(text, size)) / 2;
  page.drawText(text, { x, y, size, font, color });
}

export async function renderCertificate(data: CertificateData, verifierUrl = 'trustvc.io'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setProducer('verifiable-pdf-poc');
  const page = doc.addPage([W, H]);
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const timesItalic = await doc.embedFont(StandardFonts.TimesRomanItalic);

  // Top banner — the verification notice (verbatim wording, spec §7)
  page.drawRectangle({ x: 0, y: H - BANNER_H, width: W, height: BANNER_H, color: BANNER_BG });
  page.drawLine({ start: { x: 0, y: H - BANNER_H }, end: { x: W, y: H - BANNER_H }, thickness: 0.75, color: BANNER_LINE });
  const notice =
    `Digitally verifiable document. Viewing or printing this PDF does not verify it. ` +
    `To check authenticity, drop this file into the verifier at ${verifierUrl}. ` +
    `Certificate ID: ${data.certificateId}`;
  page.drawText(notice, { x: 24, y: H - BANNER_H + 12, size: 8.5, font: helv, color: BANNER_INK });

  // Double border below the banner
  const top = H - BANNER_H - 18;
  page.drawRectangle({ x: 30, y: 30, width: W - 60, height: top - 30, borderColor: GOLD, borderWidth: 2 });
  page.drawRectangle({ x: 36, y: 36, width: W - 72, height: top - 42, borderColor: GOLD, borderWidth: 0.75 });

  centered(page, 'CERTIFICATE OF COMPLETION', top - 80, timesBold, 30, GOLD);
  centered(page, data.organisation.toUpperCase(), top - 105, helv, 11, MUTED);
  centered(page, 'This certificate is awarded to', top - 160, timesItalic, 13, MUTED);
  centered(page, data.recipientName, top - 195, timesItalic, 28);
  centered(page, 'for successfully completing', top - 230, timesItalic, 13, MUTED);
  centered(page, data.courseTitle, top - 260, times, 18);
  const meta = [`Completed ${data.completionDate}`, data.award, data.certificateId].filter(Boolean).join('  ·  ');
  centered(page, meta, top - 290, helv, 10, MUTED);

  // Signature lines
  for (const [x, label] of [[170, 'Programme Director'], [W - 330, 'Registrar']] as const) {
    page.drawLine({ start: { x, y: 95 }, end: { x: x + 160, y: 95 }, thickness: 0.75, color: INK });
    page.drawText(label, { x: x + 80 - helv.widthOfTextAtSize(label, 9) / 2, y: 82, size: 9, font: helv, color: MUTED });
  }

  return doc.save({ useObjectStreams: false });
}
```

- [ ] **Step 5: Run tests, then visual smoke check**

Run: `npm test -- --run tests/renderCertificate.test.ts`
Expected: 3 passed.

```bash
npx tsx -e "
import { renderCertificate } from './src/pdf/renderCertificate.js';
import { writeFileSync } from 'fs';
writeFileSync('samples/certificate-preview.pdf', await renderCertificate({
  recipientName: 'Jane Tan Wei Ling', courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15', award: 'Distinction',
  certificateId: 'VPDF-2026-00001', organisation: 'Verifiable PDF Demo Institute',
}));
"
open samples/certificate-preview.pdf
```

Expected: banner strip on top, centered certificate, two signature lines. Adjust y-coordinates if anything overlaps — then re-run the tests.

- [ ] **Step 6: Commit**

```bash
git add src/pdf/renderCertificate.ts src/certificateSchema.ts tests/renderCertificate.test.ts
git commit -m "feat: A4-landscape certificate renderer with top-banner notice"
```

---

### Task 5: Issuer identity — keypair, DID document, signing service

**Files:**
- Create: `scripts/gen-keypair.cjs`, `scripts/setup.ts`
- Create: `server/services/signVC.ts`
- Test: `tests/identity.test.ts`
- Create (by running setup): `keys/keypair.json` (gitignored), `keys/did.json`, `hosting/.well-known/did.json`

**Interfaces:**
- Produces:
  - `buildKeypairJson(subdomain: string, raw: {publicKeyMultibase: string; secretKeyMultibase: string}): KeypairJson`
  - `buildDidDocument(subdomain: string, publicKeyMultibase: string): object`
  - `signVC(unsignedVC: object): Promise<object>` — signs with `ecdsa-sd-2023`, `mandatoryPointers: ['/pdfBinding']`; loads key from `keys/keypair.json` or `PRIVATE_KEY_JSON` env.
  - Constant `ISSUER_DID = 'did:web:vpdf.hendrypoh.com'` exported from `server/services/signVC.ts`.

- [ ] **Step 1: Write gen-keypair.cjs (CJS on purpose — @trustvc ESM dist is broken)**

```javascript
// scripts/gen-keypair.cjs
'use strict';
const { generateDidKeyPair, CryptoSuite } = require('@trustvc/w3c-issuer');

generateDidKeyPair(CryptoSuite.EcdsaSd2023)
  .then((result) => {
    process.stdout.write(JSON.stringify(result.didKeyPairs));
    process.exit(0);
  })
  .catch((err) => {
    process.stderr.write(String(err));
    process.exit(1);
  });
```

- [ ] **Step 2: Write the failing test for the pure builders**

```typescript
// tests/identity.test.ts
import { describe, it, expect } from 'vitest';
import { buildKeypairJson, buildDidDocument } from '../scripts/setup';

describe('identity builders', () => {
  it('builds a Multikey keypair json', () => {
    const kp = buildKeypairJson('vpdf.hendrypoh.com', {
      publicKeyMultibase: 'zPUB',
      secretKeyMultibase: 'zSEC',
    });
    expect(kp).toEqual({
      '@context': 'https://w3id.org/security/multikey/v1',
      id: 'did:web:vpdf.hendrypoh.com#key-1',
      type: 'Multikey',
      controller: 'did:web:vpdf.hendrypoh.com',
      publicKeyMultibase: 'zPUB',
      secretKeyMultibase: 'zSEC',
    });
  });

  it('builds a did:web DID document exposing only the public key', () => {
    const didDoc = buildDidDocument('vpdf.hendrypoh.com', 'zPUB') as any;
    expect(didDoc.id).toBe('did:web:vpdf.hendrypoh.com');
    expect(didDoc.verificationMethod[0].publicKeyMultibase).toBe('zPUB');
    expect(didDoc.assertionMethod).toEqual(['did:web:vpdf.hendrypoh.com#key-1']);
    expect(JSON.stringify(didDoc)).not.toContain('zSEC');
  });
});
```

Run: `npm test -- --run tests/identity.test.ts` → Expected: FAIL (module not found).

- [ ] **Step 3: Write scripts/setup.ts**

```typescript
// scripts/setup.ts
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

export const SUBDOMAIN = 'vpdf.hendrypoh.com';

export interface RawKeyPair {
  publicKeyMultibase: string;
  secretKeyMultibase: string;
}

export function buildKeypairJson(subdomain: string, raw: RawKeyPair) {
  const didWeb = `did:web:${subdomain}`;
  return {
    '@context': 'https://w3id.org/security/multikey/v1',
    id: `${didWeb}#key-1`,
    type: 'Multikey',
    controller: didWeb,
    publicKeyMultibase: raw.publicKeyMultibase,
    secretKeyMultibase: raw.secretKeyMultibase,
  };
}

export function buildDidDocument(subdomain: string, publicKeyMultibase: string) {
  const didWeb = `did:web:${subdomain}`;
  const keyId = `${didWeb}#key-1`;
  return {
    '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
    id: didWeb,
    verificationMethod: [{ id: keyId, type: 'Multikey', controller: didWeb, publicKeyMultibase }],
    authentication: [keyId],
    assertionMethod: [keyId],
  };
}

function main() {
  const keysDir = join(process.cwd(), 'keys');
  const wellKnown = join(process.cwd(), 'hosting', '.well-known');
  const keypairPath = join(keysDir, 'keypair.json');
  if (existsSync(keypairPath)) {
    console.log('keys/keypair.json already exists — refusing to overwrite.');
    return;
  }
  mkdirSync(keysDir, { recursive: true });
  mkdirSync(wellKnown, { recursive: true });
  const rawOut = execFileSync('node', [join(process.cwd(), 'scripts', 'gen-keypair.cjs')], {
    encoding: 'utf-8',
  });
  const raw = JSON.parse(rawOut) as RawKeyPair;
  const keypair = buildKeypairJson(SUBDOMAIN, raw);
  const didDoc = buildDidDocument(SUBDOMAIN, raw.publicKeyMultibase);
  writeFileSync(keypairPath, JSON.stringify(keypair, null, 2));
  writeFileSync(join(keysDir, 'did.json'), JSON.stringify(didDoc, null, 2));
  writeFileSync(join(wellKnown, 'did.json'), JSON.stringify(didDoc, null, 2));
  console.log(`Wrote keys/keypair.json (SECRET, gitignored), keys/did.json, hosting/.well-known/did.json for did:web:${SUBDOMAIN}`);
}

if (process.argv[1]?.endsWith('setup.ts')) main();
```

- [ ] **Step 4: Write the signing service (YOLK recipe, adapted)**

```typescript
// server/services/signVC.ts
import { readFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';

// @trustvc/trustvc's ESM dist has broken transitive deps — load the CJS dist.
const _require = createRequire(import.meta.url);
const { signW3C } = _require('@trustvc/trustvc') as {
  signW3C: (
    credential: object,
    keyPair: object,
    cryptoSuite?: string,
    options?: { mandatoryPointers?: string[] },
  ) => Promise<{ signed?: object; error?: string }>;
};

export const ISSUER_DID = 'did:web:vpdf.hendrypoh.com';

const KEYPAIR_PATH = join(process.cwd(), 'keys', 'keypair.json');
let cachedKeypair: object | null = null;

export function loadKeypair(): object {
  if (cachedKeypair) return cachedKeypair;
  const envKey = process.env.PRIVATE_KEY_JSON;
  if (envKey) {
    cachedKeypair = JSON.parse(envKey);
    return cachedKeypair!;
  }
  try {
    cachedKeypair = JSON.parse(readFileSync(KEYPAIR_PATH, 'utf-8'));
    return cachedKeypair!;
  } catch {
    throw new Error('keys/keypair.json not found. Run "npx tsx scripts/setup.ts" first.');
  }
}

export async function signVC(unsignedVC: object): Promise<object> {
  const keyPair = loadKeypair();
  const result = await signW3C(unsignedVC, keyPair, 'ecdsa-sd-2023', {
    mandatoryPointers: ['/pdfBinding'],
  });
  if (result.error || !result.signed) {
    throw new Error(typeof result.error === 'string' ? result.error : 'signW3C returned no signed document');
  }
  return result.signed;
}
```

- [ ] **Step 5: Run tests, then run setup for real**

Run: `npm test -- --run tests/identity.test.ts` → Expected: 2 passed.

```bash
npx tsx scripts/setup.ts
cat keys/did.json   # sanity: contains did:web:vpdf.hendrypoh.com, no secretKeyMultibase
```

Expected: three files written; `keys/keypair.json` NOT tracked by git (`git status` must not list it).

- [ ] **Step 6: Commit**

```bash
git add scripts tests/identity.test.ts server/services/signVC.ts keys/did.json hosting/.well-known/did.json
git commit -m "feat: did:web identity setup + TrustVC signing service (mandatory pdfBinding pointer)"
```

---

### Task 6: Hosted status list

**Files:**
- Create: `scripts/create-status-list.ts`, `scripts/revoke.ts`
- Test: `tests/statusList.test.ts`
- Create (by running the script): `hosting/status/1.json`

**Interfaces:**
- Consumes: `loadKeypair` (Task 5).
- Produces: signed `BitstringStatusListCredential` at `hosting/status/1.json`, id `https://vpdf.hendrypoh.com/status/1.json`, purpose `revocation`, length 131072. `scripts/revoke.ts <index> [--restore]` flips a bit and re-signs.

- [ ] **Step 1: Write scripts/create-status-list.ts**

```typescript
// scripts/create-status-list.ts
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';
import { loadKeypair } from '../server/services/signVC.js';

const _require = createRequire(import.meta.url);
const { signW3C, credentialStatus } = _require('@trustvc/trustvc');

export const STATUS_LIST_URL = 'https://vpdf.hendrypoh.com/status/1.json';
export const STATUS_LIST_LENGTH = 131072;

async function main() {
  const keyPair = loadKeypair();
  const list = new credentialStatus.StatusList({ length: STATUS_LIST_LENGTH });
  const encodedList = await list.encode();
  const unsigned = await credentialStatus.createCredentialStatusPayload(
    {
      id: STATUS_LIST_URL,
      credentialSubject: {
        id: `${STATUS_LIST_URL}#list`,
        type: 'BitstringStatusList',
        statusPurpose: 'revocation',
        encodedList,
      },
    },
    keyPair,
    'BitstringStatusListCredential',
    'ecdsa-sd-2023',
  );
  const result = await signW3C(unsigned, keyPair, 'ecdsa-sd-2023');
  if (result.error || !result.signed) throw new Error(result.error ?? 'signing failed');
  mkdirSync(join(process.cwd(), 'hosting', 'status'), { recursive: true });
  writeFileSync(join(process.cwd(), 'hosting', 'status', '1.json'), JSON.stringify(result.signed, null, 2));
  console.log('Wrote hosting/status/1.json');
}

if (process.argv[1]?.endsWith('create-status-list.ts')) main();
```

Note: `createCredentialStatusPayload`'s exact options shape comes from `@trustvc/w3c-credential-status` typings — if the call rejects, run `cat node_modules/@trustvc/w3c-credential-status/dist/types/lib/types.d.ts` and match `CreateVCCredentialStatusOptions` exactly; the fields above (id + credentialSubject with type/statusPurpose/encodedList) are from those typings as of v2.x.

- [ ] **Step 2: Write scripts/revoke.ts**

```typescript
// scripts/revoke.ts
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';
import { loadKeypair } from '../server/services/signVC.js';

const _require = createRequire(import.meta.url);
const { signW3C, credentialStatus } = _require('@trustvc/trustvc');

async function main() {
  const index = Number(process.argv[2]);
  const restore = process.argv.includes('--restore');
  if (!Number.isInteger(index) || index < 0) {
    console.error('Usage: npx tsx scripts/revoke.ts <statusListIndex> [--restore]');
    process.exit(1);
  }
  const path = join(process.cwd(), 'hosting', 'status', '1.json');
  const current = JSON.parse(readFileSync(path, 'utf-8'));
  const list = await credentialStatus.StatusList.decode({
    encodedList: current.credentialSubject.encodedList,
  });
  list.setStatus(index, !restore);
  const unsigned = { ...current, credentialSubject: { ...current.credentialSubject, encodedList: await list.encode() } };
  delete unsigned.proof;
  const keyPair = loadKeypair();
  const result = await signW3C(unsigned, keyPair, 'ecdsa-sd-2023');
  if (result.error || !result.signed) throw new Error(result.error ?? 'signing failed');
  writeFileSync(path, JSON.stringify(result.signed, null, 2));
  console.log(`Index ${index} ${restore ? 'restored' : 'REVOKED'}. Push hosting/ to publish.`);
}

main();
```

- [ ] **Step 3: Write the test**

```typescript
// tests/statusList.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { createRequire } from 'module';

const _require = createRequire(import.meta.url);
const { credentialStatus } = _require('@trustvc/trustvc');

describe('hosting/status/1.json', () => {
  it('is a signed BitstringStatusList with a decodable, all-clear list', async () => {
    const vc = JSON.parse(readFileSync('hosting/status/1.json', 'utf-8'));
    expect(vc.issuer).toBe('did:web:vpdf.hendrypoh.com');
    expect(vc.credentialSubject.statusPurpose).toBe('revocation');
    expect(vc.proof).toBeDefined();
    const list = await credentialStatus.StatusList.decode({
      encodedList: vc.credentialSubject.encodedList,
    });
    expect(list.getStatus(0)).toBe(false);
    expect(list.getStatus(42)).toBe(false);
  });
});
```

- [ ] **Step 4: Run the script, then the test**

```bash
npx tsx scripts/create-status-list.ts
npm test -- --run tests/statusList.test.ts
```

Expected: file written; 1 test passed. (Signing may fetch remote JSON-LD contexts on first run — network required.)

- [ ] **Step 5: Commit**

```bash
git add scripts/create-status-list.ts scripts/revoke.ts tests/statusList.test.ts hosting/status/1.json
git commit -m "feat: hosted BitstringStatusList (revocation) + revoke script"
```

---

### Task 7: VC assembly

**Files:**
- Create: `src/vc/assembleVC.ts`
- Test: `tests/assembleVC.test.ts`

**Interfaces:**
- Consumes: `CertificateData` (Task 4).
- Produces: `assembleVC(data: CertificateData, binding: { digest: string; byteLength: number }, statusIndex: number, issuerDid?: string): object` — unsigned VC; `pdfBinding` is a TOP-LEVEL sibling of `credentialSubject` (spec §4).

- [ ] **Step 1: Write the failing test**

```typescript
// tests/assembleVC.test.ts
import { describe, it, expect } from 'vitest';
import { assembleVC } from '../src/vc/assembleVC';

const DATA = {
  recipientName: 'Jane Tan Wei Ling',
  courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15',
  award: 'Distinction',
  certificateId: 'VPDF-2026-00001',
  organisation: 'Verifiable PDF Demo Institute',
};

describe('assembleVC', () => {
  it('assembles the unsigned VC per spec', () => {
    const vc = assembleVC(DATA, { digest: 'abc123', byteLength: 54321 }, 7) as any;
    expect(vc['@context'][0]).toBe('https://www.w3.org/ns/credentials/v2');
    expect(vc.issuer).toBe('did:web:vpdf.hendrypoh.com');
    expect(vc.validFrom).toBe('2026-06-15T00:00:00Z');
    expect(vc.credentialSubject).toMatchObject({ ...DATA, type: ['CompletionCertificate'] });
    expect(vc.pdfBinding).toEqual({ digest: 'abc123', byteLength: 54321 });
    expect(vc.credentialStatus).toEqual({
      id: 'https://vpdf.hendrypoh.com/status/1.json#7',
      type: 'BitstringStatusListEntry',
      statusPurpose: 'revocation',
      statusListIndex: '7',
      statusListCredential: 'https://vpdf.hendrypoh.com/status/1.json',
    });
  });

  it('omits award when undefined', () => {
    const { award, ...rest } = DATA;
    const vc = assembleVC({ ...rest, award: undefined }, { digest: 'x', byteLength: 1 }, 0) as any;
    expect('award' in vc.credentialSubject).toBe(false);
  });
});
```

Run: `npm test -- --run tests/assembleVC.test.ts` → Expected: FAIL.

- [ ] **Step 2: Implement**

```typescript
// src/vc/assembleVC.ts
import type { CertificateData } from '../certificateSchema.js';

const STATUS_LIST_URL = 'https://vpdf.hendrypoh.com/status/1.json';

export function assembleVC(
  data: CertificateData,
  binding: { digest: string; byteLength: number },
  statusIndex: number,
  issuerDid = 'did:web:vpdf.hendrypoh.com',
) {
  const subject: Record<string, unknown> = {
    type: ['CompletionCertificate'],
    recipientName: data.recipientName,
    courseTitle: data.courseTitle,
    completionDate: data.completionDate,
    certificateId: data.certificateId,
    organisation: data.organisation,
  };
  if (data.award !== undefined) subject.award = data.award;

  return {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      { '@vocab': 'https://vpdf.hendrypoh.com/vocab#' },
    ],
    type: ['VerifiableCredential'],
    issuer: issuerDid,
    validFrom: `${data.completionDate}T00:00:00Z`,
    credentialStatus: {
      id: `${STATUS_LIST_URL}#${statusIndex}`,
      type: 'BitstringStatusListEntry',
      statusPurpose: 'revocation',
      statusListIndex: String(statusIndex),
      statusListCredential: STATUS_LIST_URL,
    },
    credentialSubject: subject,
    pdfBinding: { digest: binding.digest, byteLength: binding.byteLength },
  };
}
```

- [ ] **Step 3: Run tests to verify pass**

Run: `npm test -- --run tests/assembleVC.test.ts` → Expected: 2 passed.

- [ ] **Step 4: Sign-and-tamper smoke test (proves pdfBinding is signature-covered)**

```bash
npx tsx -e "
import { assembleVC } from './src/vc/assembleVC.js';
import { signVC } from './server/services/signVC.js';
import { createRequire } from 'module';
const _require = createRequire(import.meta.url);
const { verifyW3CSignature } = _require('@trustvc/trustvc');
const unsigned = assembleVC({ recipientName: 'T', courseTitle: 'C', completionDate: '2026-06-15', certificateId: 'VPDF-2026-00000', organisation: 'O' }, { digest: 'aa', byteLength: 10 }, 0);
const signed = await signVC(unsigned);
console.log('proof type:', signed.proof?.type, signed.proof?.cryptosuite);
const tampered = JSON.parse(JSON.stringify(signed));
tampered.pdfBinding.digest = 'bb';
const good = await verifyW3CSignature(signed);
const bad = await verifyW3CSignature(tampered);
console.log('untampered verified:', good.verified, '| tampered pdfBinding verified:', bad.verified);
"
```

Expected: `proof type: DataIntegrityProof ecdsa-sd-2023`, `untampered verified: true | tampered pdfBinding verified: false`. **Requires network + the DID document live** — if `vpdf.hendrypoh.com` isn't hosted yet (Task 8), the resolver can't fetch the DID document; defer this step until after Task 8 and re-run it then. Record the outcome either way.

- [ ] **Step 5: Commit**

```bash
git add src/vc tests/assembleVC.test.ts
git commit -m "feat: VC assembly with top-level pdfBinding and status-list entry"
```

---### Task 8: Publish hosting/ to GitHub Pages at vpdf.hendrypoh.com

**Files:**
- Create: `hosting/CNAME`, `hosting/.nojekyll`, `.github/workflows/deploy-hosting.yml`

**Interfaces:**
- Produces: `https://vpdf.hendrypoh.com/.well-known/did.json` and `https://vpdf.hendrypoh.com/status/1.json` live over HTTPS. Everything downstream (signature verification, status checks) depends on this.

⚠️ This task has HUMAN steps (GitHub repo creation, DNS record). Do them with the user or flag them clearly.

- [ ] **Step 1: Write the Pages artifacts**

```bash
printf 'vpdf.hendrypoh.com\n' > hosting/CNAME
touch hosting/.nojekyll
```

```yaml
# .github/workflows/deploy-hosting.yml
name: Deploy hosting to GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
jobs:
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/upload-pages-artifact@v3
        with:
          path: hosting
      - id: deployment
        uses: actions/deploy-pages@v4
```

- [ ] **Step 2: Commit and push the repo to GitHub**

```bash
git add hosting/CNAME hosting/.nojekyll .github/workflows/deploy-hosting.yml
git commit -m "feat: GitHub Pages deploy for did:web + status list hosting"
gh repo create pohhendry/verifiable-pdf --private --source . --push
```

(If `gh` isn't authenticated, ask the user to run `! gh auth login`.)

- [ ] **Step 3: HUMAN — enable Pages + DNS**

1. Repo → Settings → Pages → Source: **GitHub Actions**.
2. DNS (wherever hendrypoh.com is managed): add `CNAME` record `vpdf` → `pohhendry.github.io.`
3. Re-run the workflow if the first run raced the Pages enablement: `gh workflow run deploy-hosting.yml`.

- [ ] **Step 4: Verify live**

```bash
curl -sf https://vpdf.hendrypoh.com/.well-known/did.json | head -c 400
curl -sf https://vpdf.hendrypoh.com/status/1.json | head -c 200
```

Expected: both return JSON (DID document shows `did:web:vpdf.hendrypoh.com`). DNS may take minutes — retry before declaring failure. Then go back and run **Task 7 Step 4** (sign-and-tamper smoke) and record its output.

- [ ] **Step 5: Commit any leftovers**

```bash
git status --short   # should be clean; commit anything intentional that isn't
```

---

### Task 9: Express backend — POST /api/issue

**Files:**
- Create: `server/index.ts`, `server/routes/issue.ts`, `server/services/counter.ts`
- Test: `tests/issueApi.test.ts`

**Interfaces:**
- Consumes: `renderCertificate` (Task 4), `assembleVC` (Task 7), `signVC` (Task 5), `appendVcAttachment`/`checkCarrier`/`digestHex` (Tasks 2–3), `certificateSchema` (Task 4).
- Produces: `POST /api/issue` — body = certificateSchema fields; response `200 application/pdf` (Content-Disposition `attachment; filename="certificate-<id>.pdf"`) or `400` (validation) / `500` (pipeline). Express app exported as default from `server/index.ts` (listens only when run directly), port 3001.
- `nextIssuance(): { certificateId: string; statusIndex: number }` — persistent counter in `keys/issuance-counter.json`.

- [ ] **Step 1: Write the failing API test**

```typescript
// tests/issueApi.test.ts
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../server/index';
import { checkCarrier } from '../src/pdf/verifyCarrier';

const FORM = {
  recipientName: 'Jane Tan Wei Ling',
  courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15',
  award: 'Distinction',
  organisation: 'Verifiable PDF Demo Institute',
};

describe('POST /api/issue', () => {
  it('returns a verifiable PDF whose carrier checks pass', async () => {
    const res = await request(app).post('/api/issue').send(FORM);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const bytes = new Uint8Array(res.body);
    const carrier = await checkCarrier(bytes);
    expect(carrier.hasCredential).toBe(true);
    expect(carrier.visualLayerIntact).toBe(true);
    expect(carrier.modifiedAfterSigning).toBe(false);
    expect(carrier.vc.credentialSubject.recipientName).toBe(FORM.recipientName);
    expect(carrier.vc.proof).toBeDefined();
  });

  it('rejects invalid input with 400', async () => {
    const res = await request(app).post('/api/issue').send({ ...FORM, completionDate: 'nope' });
    expect(res.status).toBe(400);
  });
});
```

Run: `npm test -- --run tests/issueApi.test.ts` → Expected: FAIL (no server module). Note: the passing run needs `keys/keypair.json` (Task 5 setup) and network for JSON-LD contexts.

- [ ] **Step 2: Implement the counter**

```typescript
// server/services/counter.ts
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const COUNTER_PATH = join(process.cwd(), 'keys', 'issuance-counter.json');

export function nextIssuance(): { certificateId: string; statusIndex: number } {
  const n = existsSync(COUNTER_PATH)
    ? (JSON.parse(readFileSync(COUNTER_PATH, 'utf-8')).next as number)
    : 1;
  writeFileSync(COUNTER_PATH, JSON.stringify({ next: n + 1 }));
  return { certificateId: `VPDF-2026-${String(n).padStart(5, '0')}`, statusIndex: n };
}
```

- [ ] **Step 3: Implement the route (the pipeline, spec §5 order)**

```typescript
// server/routes/issue.ts
import { Router, type Request, type Response } from 'express';
import { certificateSchema } from '../../src/certificateSchema.js';
import { renderCertificate } from '../../src/pdf/renderCertificate.js';
import { appendVcAttachment } from '../../src/pdf/appendAttachment.js';
import { checkCarrier, digestHex } from '../../src/pdf/verifyCarrier.js';
import { assembleVC } from '../../src/vc/assembleVC.js';
import { signVC } from '../services/signVC.js';
import { nextIssuance } from '../services/counter.js';

const router = Router();

router.post('/issue', async (req: Request, res: Response) => {
  const parsed = certificateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input', issues: parsed.error.issues });
    return;
  }
  try {
    const { certificateId, statusIndex } = nextIssuance();
    const data = { ...parsed.data, certificateId };
    // 1. render → 2. hash → 3. assemble → 4. sign → 5. append → 6. self-check
    const basePdf = await renderCertificate(data);
    const digest = await digestHex(basePdf);
    const unsigned = assembleVC(data, { digest, byteLength: basePdf.length }, statusIndex);
    const signed = await signVC(unsigned);
    const vcBytes = new TextEncoder().encode(JSON.stringify(signed, null, 2));
    const finalPdf = await appendVcAttachment(basePdf, vcBytes);
    const check = await checkCarrier(finalPdf);
    if (!check.hasCredential || !check.visualLayerIntact || check.modifiedAfterSigning) {
      throw new Error(`self-check failed: ${JSON.stringify({ ...check, baseBytes: undefined, raw: undefined, vc: undefined })}`);
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="certificate-${certificateId}.pdf"`);
    res.send(Buffer.from(finalPdf));
  } catch (err) {
    console.error('Issuance error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Issuance failed' });
  }
});

export default router;
```

- [ ] **Step 4: Implement the server entry**

```typescript
// server/index.ts
import express from 'express';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import issueRouter from './routes/issue.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '1mb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', issueRouter);

const distPath = join(__dirname, '..', 'dist');
if (existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('/*path', (_req, res) => res.sendFile(join(distPath, 'index.html'))); // Express 5: '/*path', not '*'
}

const PORT = process.env.PORT ?? 3001;
if (process.argv[1]?.endsWith('server/index.ts') || process.argv[1]?.endsWith('server/index.js')) {
  app.listen(PORT, () => console.log(`Issuer API on :${PORT}`));
}
export default app;
```

- [ ] **Step 5: Run tests to verify pass**

Run: `npm test -- --run tests/issueApi.test.ts`
Expected: 2 passed (network needed for context fetch during signing). If supertest's `res.body` isn't a Buffer, add `.buffer().parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); })` to the request chain.

- [ ] **Step 6: Commit**

```bash
git add server tests/issueApi.test.ts
git commit -m "feat: /api/issue pipeline — render, hash, sign, append, self-check"
```

---

### Task 10: React frontend

**Files:**
- Create: `index.html`, `src/main.tsx`, `src/App.tsx`, `src/App.css`, `vite.config.ts`
- Modify: `package.json` (scripts + deps)

**Interfaces:**
- Consumes: `POST /api/issue` (Task 9), `certificateSchema` (Task 4).
- Produces: `npm run dev` serves the form at `http://localhost:5173`, proxying `/api` to `:3001`; submit downloads `certificate-<id>.pdf`.

- [ ] **Step 1: Install frontend deps and scripts**

```bash
npm install react react-dom
npm install -D @vitejs/plugin-react vite @types/react @types/react-dom concurrently
npm pkg set scripts.dev="concurrently \"vite\" \"node --watch --import tsx/esm server/index.ts\"" scripts.build="vite build"
```

- [ ] **Step 2: Write vite.config.ts, index.html, main.tsx**

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:3001' } },
});
```

```html
<!-- index.html -->
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Verifiable PDF — Issuer</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

```typescript
// src/main.tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
```

- [ ] **Step 3: Write App.tsx (form + live preview + download)**

```tsx
// src/App.tsx
import { useState } from 'react';
import { certificateSchema, type CertificateFormData } from './certificateSchema';

const EMPTY: CertificateFormData = {
  recipientName: '',
  courseTitle: '',
  completionDate: '',
  award: undefined,
  organisation: 'Verifiable PDF Demo Institute',
};

const NOTICE =
  'Digitally verifiable document. Viewing or printing this PDF does not verify it. ' +
  'To check authenticity, drop this file into the verifier at trustvc.io.';

export default function App() {
  const [form, setForm] = useState<CertificateFormData>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = certificateSchema.safeParse(form);

  const set = (k: keyof CertificateFormData) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value || undefined }));

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.success ? parsed.data : form),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Server error ${res.status}`);
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'certificate.pdf';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Issuance failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <section className="pane form-pane">
        <h1>Issue a Verifiable PDF</h1>
        <label>Recipient name<input value={form.recipientName} onChange={set('recipientName')} /></label>
        <label>Course title<input value={form.courseTitle} onChange={set('courseTitle')} /></label>
        <label>Completion date<input type="date" value={form.completionDate} onChange={set('completionDate')} /></label>
        <label>Award (optional)<input value={form.award ?? ''} onChange={set('award')} /></label>
        <label>Organisation<input value={form.organisation} onChange={set('organisation')} /></label>
        <button disabled={!parsed.success || busy} onClick={issue}>
          {busy ? 'Signing…' : 'Issue verifiable PDF'}
        </button>
        {error && <p className="error">{error}</p>}
      </section>
      <section className="pane preview-pane">
        <div className="banner">🛡 {NOTICE}</div>
        <div className="cert">
          <div className="cert-title">CERTIFICATE OF COMPLETION</div>
          <div className="cert-org">{form.organisation || '—'}</div>
          <div className="cert-awarded">This certificate is awarded to</div>
          <div className="cert-name">{form.recipientName || '—'}</div>
          <div className="cert-awarded">for successfully completing</div>
          <div className="cert-course">{form.courseTitle || '—'}</div>
          <div className="cert-meta">
            {[form.completionDate && `Completed ${form.completionDate}`, form.award].filter(Boolean).join(' · ')}
          </div>
        </div>
      </section>
    </div>
  );
}
```

```css
/* src/App.css */
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #f4f4f5; }
.layout { display: flex; gap: 24px; padding: 24px; max-width: 1200px; margin: 0 auto; }
.pane { flex: 1; }
.form-pane label { display: block; margin: 12px 0; font-size: 14px; color: #333; }
.form-pane input { display: block; width: 100%; padding: 8px; margin-top: 4px; border: 1px solid #ccc; border-radius: 4px; }
.form-pane button { margin-top: 16px; padding: 10px 20px; font-size: 15px; cursor: pointer; }
.error { color: #b00020; }
.preview-pane { background: white; border: 1px solid #ddd; }
.banner { background: #f4f1e8; border-bottom: 1px solid #d8cfae; color: #6b6350; font-size: 11px; padding: 8px 14px; }
.cert { border: 3px double #b08d3e; margin: 18px; padding: 32px 24px; text-align: center; font-family: Georgia, serif; }
.cert-title { color: #8a6d2f; letter-spacing: 3px; font-size: 22px; }
.cert-org { color: #999; letter-spacing: 2px; font-size: 11px; text-transform: uppercase; margin-top: 6px; }
.cert-awarded { font-style: italic; color: #666; margin-top: 22px; font-size: 13px; }
.cert-name { font-size: 26px; font-style: italic; margin-top: 8px; }
.cert-course { font-size: 17px; margin-top: 8px; }
.cert-meta { color: #666; font-size: 12px; margin-top: 18px; }
```

- [ ] **Step 4: Manual end-to-end check**

```bash
npm run dev
```

Open http://localhost:5173 → fill the form → Issue → a PDF downloads. Open it in Preview: banner + certificate render; `npx tsx -e "..."` with `checkCarrier` on the downloaded file passes (or simply re-run `npm test -- --run tests/issueApi.test.ts`).

- [ ] **Step 5: Commit**

```bash
git add index.html src/main.tsx src/App.tsx src/App.css vite.config.ts package.json package-lock.json
git commit -m "feat: issuer frontend — form, live preview, one-click verifiable PDF download"
```

---

### Task 11: Verifier fork — accept Verifiable PDFs

⚠️ Separate repo: `/Users/dryhen/Git/trustvc-website` (fork of github.com/TrustVC/trustvc-website). TrustVC's verification logic is untouched; all changes are edge/UI.

**Files (in the fork):**
- Create: `src/utils/verifiablePdf.ts` (+ copied `appendAttachment.ts`)
- Modify: `src/components/home/VerifySection/useVerify.ts` (function `processFile`, ~line 772; drop/file-input handlers ~868/877)
- Modify: `src/components/home/VerifySection/VerifySection.tsx` (dropzone `accept`, ~line 1056; results area)
- Create: `src/components/home/VerifySection/CarrierPanel.tsx`

**Interfaces:**
- Consumes: the issuer's output file; `CarrierCheck` shape from Task 3.
- Produces: dropping a Verifiable PDF runs the existing `verifyDocument` pipeline plus a carrier panel showing visual-layer integrity and the signed-view render.

- [ ] **Step 1: Clone and run the stock verifier**

```bash
gh repo fork TrustVC/trustvc-website --clone=false   # fork under pohhendry (or skip if already forked)
git clone https://github.com/pohhendry/trustvc-website /Users/dryhen/Git/trustvc-website
cd /Users/dryhen/Git/trustvc-website
cp .env.example .env   # defaults; verify dropzone works without secrets
npm install
npm run dev
```

Expected: site opens; dropping a known-good VC JSON (e.g. YOLK `.tt` file) verifies. If `.env` blanks break boot, stub only the offending vars — do NOT wire real Sentry/Sanity.

- [ ] **Step 2: Add deps + port the carrier code**

```bash
cd /Users/dryhen/Git/trustvc-website
npm install pdf-lib pdfjs-dist
cp /Users/dryhen/projects/verifiable-pdf/src/pdf/appendAttachment.ts src/utils/appendAttachment.ts
```

```typescript
// src/utils/verifiablePdf.ts  (browser port of the issuer's extractor + carrier check)
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { appendVcAttachment, ATTACHMENT_NAME } from './appendAttachment';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface CarrierCheck {
  hasCredential: boolean;
  vc?: any;
  raw?: Uint8Array;
  baseBytes?: Uint8Array;
  visualLayerIntact?: boolean;
  modifiedAfterSigning?: boolean;
  error?: 'EMBEDDED_CREDENTIAL_CORRUPTED' | 'NO_PDF_BINDING' | 'BAD_BYTE_LENGTH';
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 &&
    bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

async function digestHex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function extractVc(bytes: Uint8Array): Promise<{ vc: any; raw: Uint8Array } | null> {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const attachments = (await doc.getAttachments()) as Record<string, { filename: string; content: Uint8Array }> | null;
    if (!attachments) return null;
    const entry = Object.values(attachments).find((a) => a.filename === ATTACHMENT_NAME);
    if (!entry) return null;
    const raw = new Uint8Array(entry.content);
    try {
      return { vc: JSON.parse(new TextDecoder().decode(raw)), raw };
    } catch {
      throw new Error('EMBEDDED_CREDENTIAL_CORRUPTED');
    }
  } finally {
    await doc.destroy();
  }
}

export async function checkVerifiablePdf(fileBytes: Uint8Array): Promise<CarrierCheck> {
  let extraction;
  try {
    extraction = await extractVc(fileBytes);
  } catch (err) {
    if (err instanceof Error && err.message === 'EMBEDDED_CREDENTIAL_CORRUPTED') {
      return { hasCredential: true, error: 'EMBEDDED_CREDENTIAL_CORRUPTED' };
    }
    throw err;
  }
  if (!extraction) return { hasCredential: false };
  const { vc, raw } = extraction;
  const binding = vc?.pdfBinding;
  if (!binding?.digest || typeof binding.byteLength !== 'number') {
    return { hasCredential: true, vc, raw, error: 'NO_PDF_BINDING' };
  }
  const n = binding.byteLength;
  if (n <= 0 || n >= fileBytes.length) {
    return { hasCredential: true, vc, raw, visualLayerIntact: false, error: 'BAD_BYTE_LENGTH' };
  }
  const baseBytes = fileBytes.slice(0, n);
  const visualLayerIntact = (await digestHex(baseBytes)) === binding.digest;
  let modifiedAfterSigning = false;
  if (visualLayerIntact) {
    const expected = await appendVcAttachment(baseBytes, raw);
    modifiedAfterSigning =
      expected.length !== fileBytes.length || !expected.every((b, i) => b === fileBytes[i]);
  }
  return { hasCredential: true, vc, raw, baseBytes, visualLayerIntact, modifiedAfterSigning };
}
```

- [ ] **Step 3: Patch `useVerify.ts` — branch on PDF before the JSON.parse**

In `src/components/home/VerifySection/useVerify.ts`, add state + imports, and patch `processFile`. The current code reads:

```typescript
const text = await file.text()
parsedDoc = JSON.parse(text)
```

Replace the read-and-parse with (adapting error-handling calls to the exact setters this hook already uses in its catch block — match the existing pattern, do not invent new state names for errors):

```typescript
import { checkVerifiablePdf, isPdf, type CarrierCheck } from '../../../utils/verifiablePdf'

// inside the hook, alongside existing useState calls:
const [carrier, setCarrier] = useState<CarrierCheck | null>(null)

// inside processFile:
const bytes = new Uint8Array(await file.arrayBuffer())
if (isPdf(bytes)) {
  const carrierResult = await checkVerifiablePdf(bytes)
  setCarrier(carrierResult)
  if (!carrierResult.hasCredential) {
    // reuse the hook's existing invalid-document error path with this message:
    // 'This is a regular PDF — no embedded credential was found.'
    return
  }
  if (carrierResult.error === 'EMBEDDED_CREDENTIAL_CORRUPTED') {
    // existing error path: 'The embedded credential in this PDF is corrupted.'
    return
  }
  parsedDoc = carrierResult.vc
} else {
  setCarrier(null)
  const text = new TextDecoder().decode(bytes)
  parsedDoc = JSON.parse(text)
}
```

Also: return `carrier` from the hook's return object so the component can render it, and reset it (`setCarrier(null)`) wherever the hook resets its other per-document state (look for the reset/`reset()`/new-document handling at the top of `processFile`).

- [ ] **Step 4: Patch the dropzone accept + add the carrier panel**

In `VerifySection.tsx`: extend the file input `accept=".json,.tt,.oa"` → `accept=".json,.tt,.oa,.pdf"`.

```tsx
// src/components/home/VerifySection/CarrierPanel.tsx
import { useEffect, useMemo } from 'react'
import type { CarrierCheck } from '../../../utils/verifiablePdf'

export default function CarrierPanel({ carrier }: { carrier: CarrierCheck | null }) {
  const url = useMemo(
    () =>
      carrier?.baseBytes && carrier.visualLayerIntact
        ? URL.createObjectURL(new Blob([carrier.baseBytes], { type: 'application/pdf' }))
        : null,
    [carrier],
  )
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  if (!carrier?.hasCredential) return null

  return (
    <div style={{ marginTop: 16, border: '1px solid #d4d4d8', borderRadius: 8, padding: 16 }}>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
        {carrier.visualLayerIntact && !carrier.modifiedAfterSigning ? (
          <span style={{ color: '#15803d' }}>✓ Visual layer integrity (carrier check — signed PDF bytes match)</span>
        ) : carrier.visualLayerIntact && carrier.modifiedAfterSigning ? (
          <span style={{ color: '#b45309' }}>
            ⚠ This file was modified after signing. Only the signed view below is attested.
          </span>
        ) : (
          <span style={{ color: '#b91c1c' }}>
            ✗ The credential is authentic, but the visible document has been altered — trust only the
            verified data shown by this verifier.
          </span>
        )}
      </div>
      <p style={{ fontSize: 12, color: '#71717a', margin: '4px 0 12px' }}>
        This is a carrier-level check performed by this site, separate from the TrustVC verification
        fragments above.
      </p>
      {url ? (
        <>
          <p style={{ fontSize: 12, color: '#3f3f46', marginBottom: 6 }}>
            The document as signed by the issuer:
          </p>
          <iframe title="Signed document" src={url} style={{ width: '100%', height: 480, border: '1px solid #e4e4e7' }} />
        </>
      ) : (
        carrier.vc?.credentialSubject && (
          <pre style={{ fontSize: 12, background: '#fafafa', padding: 12, overflowX: 'auto' }}>
            {JSON.stringify(carrier.vc.credentialSubject, null, 2)}
          </pre>
        )
      )}
    </div>
  )
}
```

Render `<CarrierPanel carrier={carrier} />` immediately after the existing verification-fragments/result display in `VerifySection.tsx` (locate where the TrustVC fragment statuses render post-verification and place it below them), wiring `carrier` from the `useVerify` hook's return.

- [ ] **Step 5: Manual verification matrix**

```bash
cd /Users/dryhen/Git/trustvc-website && npm run dev
```

Drop each of these and confirm (issue a real certificate via the Task 10 frontend first; hosting from Task 8 must be live):

| File | Expected |
|---|---|
| Fresh `certificate-VPDF-….pdf` | 3 TrustVC greens + green carrier row + signed view renders |
| A plain PDF (e.g. `samples/certificate-preview.pdf`) | "regular PDF — no embedded credential" message |
| A VC JSON (YOLK `.tt`) | verifies exactly as before the patch (regression check) |

- [ ] **Step 6: Commit (in the fork)**

```bash
cd /Users/dryhen/Git/trustvc-website
git checkout -b verifiable-pdf
git add src/utils/verifiablePdf.ts src/utils/appendAttachment.ts src/components/home/VerifySection/
git commit -m "feat: accept Verifiable PDFs — extract embedded credential, carrier integrity check, signed-view render"
```

---

### Task 12: Tamper suite + demo script

**Files:**
- Create: `scripts/make-tamper-samples.ts`
- Test: `tests/tamper.test.ts`
- Create: `docs/demo-script.md`

**Interfaces:**
- Consumes: everything.
- Produces: `samples/tampered-*.pdf` (4 attack variants from a good file), automated assertions matching spec §4's tamper matrix, and the demo walkthrough doc.

- [ ] **Step 1: Write the tamper-sample generator**

```typescript
// scripts/make-tamper-samples.ts
import { readFileSync, writeFileSync } from 'fs';
import { appendVcAttachment } from '../src/pdf/appendAttachment.js';
import { extractVcAttachment } from '../src/pdf/extractAttachment.js';

// Usage: npx tsx scripts/make-tamper-samples.ts samples/certificate.pdf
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
```

- [ ] **Step 2: Write the automated tamper assertions**

```typescript
// tests/tamper.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import app from '../server/index';
import { checkCarrier } from '../src/pdf/verifyCarrier';

beforeAll(async () => {
  mkdirSync('samples', { recursive: true });
  const res = await request(app).post('/api/issue').send({
    recipientName: 'Jane Tan Wei Ling',
    courseTitle: 'Advanced Digital Trust Engineering',
    completionDate: '2026-06-15',
    organisation: 'Verifiable PDF Demo Institute',
  });
  writeFileSync('samples/certificate.pdf', Buffer.from(res.body));
  execFileSync('npx', ['tsx', 'scripts/make-tamper-samples.ts', 'samples/certificate.pdf']);
}, 120000);

const load = (f: string) => new Uint8Array(readFileSync(`samples/${f}`));

describe('tamper matrix (spec §4)', () => {
  it('visual tamper → visualLayerIntact false', async () => {
    const r = await checkCarrier(load('tampered-visual.pdf'));
    expect(r.visualLayerIntact).toBe(false);
  });
  it('overlay append → modifiedAfterSigning true', async () => {
    const r = await checkCarrier(load('tampered-overlay.pdf'));
    expect(r.visualLayerIntact).toBe(true);
    expect(r.modifiedAfterSigning).toBe(true);
  });
  it('credential swap → digest mismatch → visualLayerIntact false', async () => {
    const r = await checkCarrier(load('tampered-swap.pdf'));
    expect(r.visualLayerIntact).toBe(false);
  });
  it('credential edit → carrier passes but TrustVC signature must fail (asserted via signature check when RUN_E2E=1)', async () => {
    const r = await checkCarrier(load('tampered-credential.pdf'));
    expect(r.visualLayerIntact).toBe(true); // base untouched — this attack is caught by DOCUMENT_INTEGRITY
    if (process.env.RUN_E2E === '1') {
      const { createRequire } = await import('module');
      const { verifyW3CSignature } = createRequire(import.meta.url)('@trustvc/trustvc');
      const result = await verifyW3CSignature(r.vc);
      expect(result.verified).toBe(false);
    }
  });
});
```

- [ ] **Step 3: Run**

Run: `npm test -- --run tests/tamper.test.ts` then `RUN_E2E=1 npm test -- --run tests/tamper.test.ts` (needs Task 8 hosting live).
Expected: all pass in both modes.

- [ ] **Step 4: Write docs/demo-script.md**

```markdown
# Verifiable PDF — Demo Script

## Setup
- Issuer: `cd ~/projects/verifiable-pdf && npm run dev` → http://localhost:5173
- Verifier fork: `cd ~/Git/trustvc-website && npm run dev`

## The happy path (2 min)
1. Fill the form, click **Issue verifiable PDF** — one click, one file.
2. Open the download in Preview/Acrobat/Chrome: a normal certificate with the top-banner notice. Print it — normal printout.
3. Drop the same file into the verifier: three TrustVC greens (integrity, status, issuer) + green **Visual layer integrity** carrier row + the signed document rendered by the verifier itself.

## Tamper demos (`npx tsx scripts/make-tamper-samples.ts samples/certificate.pdf`)
| Drop | Story |
|---|---|
| `tampered-visual.pdf` | Someone edited the visible document → red visual-layer row |
| `tampered-credential.pdf` | Someone edited the embedded credential → TrustVC DOCUMENT_INTEGRITY fails |
| `tampered-overlay.pdf` | Overlay appended after signing → "modified after signing"; verifier still shows only the signed view |
| `tampered-swap.pdf` | Credential from another document → digest mismatch |

## Revocation demo
1. Note the certificate's `statusListIndex` (in the embedded credential / issuance order).
2. `npx tsx scripts/revoke.ts <index>` → commit + push `hosting/` → wait for Pages deploy.
3. Re-drop the file: DOCUMENT_STATUS fails. Restore: `npx tsx scripts/revoke.ts <index> --restore`.

## Viewer checklist (success criterion 2)
- [ ] Adobe Acrobat Reader  - [ ] Chrome built-in viewer  - [ ] macOS Preview  - [ ] iOS/Android viewer
Each: opens, renders certificate + notice, prints.
```

- [ ] **Step 5: Full suite + commit**

```bash
npm test -- --run && npx tsc --noEmit
git add scripts/make-tamper-samples.ts tests/tamper.test.ts docs/demo-script.md
git commit -m "feat: tamper suite covering the spec §4 attack matrix + demo script"
```

---

## Task order & gates

```
1 scaffold → 2 SPIKE (gate: viewers accept appended file) → 3 carrier core → 4 renderer
→ 5 identity → 6 status list → 7 assembly → 8 HOSTING (gate: DID + status live, HUMAN steps)
→ 9 backend → 10 frontend → 11 verifier fork → 12 tamper suite + demo
```

Two hard gates: Task 2 Step 6 (spike acceptance — if viewers reject the file, stop and switch to the mupdf.js fallback before building anything else) and Task 8 Step 4 (hosting live — Tasks 9's signing self-check semantics, 11's end-to-end drops, and 12's E2E mode all need it).
