// tests/statusList.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { createRequire } from 'module';

const _require = createRequire(import.meta.url);
const { credentialStatus } = _require('@trustvc/trustvc') as {
  credentialStatus: {
    StatusList: {
      decode(opts: { encodedList: string }): Promise<{
        getStatus(index: number): boolean;
      }>;
    };
  };
};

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
