import { describe, it, expect } from 'vitest';
import { buildKeypairJson, buildDidDocument } from '../scripts/setup.js';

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
