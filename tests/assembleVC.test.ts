import { describe, it, expect } from 'vitest';
import { assembleVC } from '../src/vc/assembleVC.js';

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
    const { recipientName, courseTitle, completionDate, award, certificateId, organisation } = DATA;
    expect(vc.credentialSubject).toEqual({
      type: ['CompletionCertificate'],
      recipientName,
      courseTitle,
      completionDate,
      award,
      certificateId,
      organisation,
    });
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
    const { recipientName, courseTitle, completionDate, certificateId, organisation } = rest;
    expect(vc.credentialSubject).toEqual({
      type: ['CompletionCertificate'],
      recipientName,
      courseTitle,
      completionDate,
      certificateId,
      organisation,
    });
    expect('award' in vc.credentialSubject).toBe(false);
  });
});
