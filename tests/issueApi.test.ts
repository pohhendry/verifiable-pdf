import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../server/index.js';
import { checkCarrier } from '../src/pdf/verifyCarrier.js';

const FORM = {
  recipientName: 'Jane Tan Wei Ling',
  courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15',
  award: 'Distinction',
  organisation: 'Verifiable PDF Demo Institute',
};

describe('POST /api/issue', () => {
  it('returns a verifiable PDF whose carrier checks pass', async () => {
    const res = await request(app).post('/api/issue').send(FORM).buffer().parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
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
