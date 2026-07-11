// tests/tamper.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import app from '../server/index.js';
import { checkCarrier } from '../src/pdf/verifyCarrier.js';

beforeAll(async () => {
  mkdirSync('samples', { recursive: true });
  const res = await request(app).post('/api/issue').send({
    recipientName: 'Jane Tan Wei Ling',
    courseTitle: 'Advanced Digital Trust Engineering',
    completionDate: '2026-06-15',
    organisation: 'Verifiable PDF Demo Institute',
  });
  writeFileSync('samples/certificate.pdf', Buffer.from(res.body));
  execFileSync(process.execPath, ['--import', 'tsx/esm', 'scripts/make-tamper-samples.ts', 'samples/certificate.pdf']);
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
      const { verifyDocument } = createRequire(import.meta.url)('@trustvc/trustvc');
      const frags = (await verifyDocument(r.vc)) as Array<{ type: string; status: string }>;
      const integrityValid = frags.some((f) => f.type === 'DOCUMENT_INTEGRITY' && f.status === 'VALID');
      expect(integrityValid).toBe(false); // tampered credential must NOT verify
    }
  });

  it('positive control — untampered certificate verifies all three fragment types (RUN_E2E=1 only)', async () => {
    if (process.env.RUN_E2E !== '1') return;
    const carrier = await checkCarrier(load('certificate.pdf'));
    const { createRequire } = await import('module');
    const { verifyDocument } = createRequire(import.meta.url)('@trustvc/trustvc');
    const frags = (await verifyDocument(carrier.vc)) as Array<{ type: string; status: string }>;
    for (const t of ['DOCUMENT_INTEGRITY', 'DOCUMENT_STATUS', 'ISSUER_IDENTITY']) {
      expect(frags.some((f) => f.type === t && f.status === 'VALID')).toBe(true);
    }
  });
});
