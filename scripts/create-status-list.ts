// scripts/create-status-list.ts
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';
import { loadKeypair } from '../server/services/signVC.js';

const _require = createRequire(import.meta.url);
const { signW3C, credentialStatus } = _require('@trustvc/trustvc') as {
  signW3C: (
    credential: object,
    keyPair: object,
    cryptoSuite?: string,
  ) => Promise<{ signed?: object; error?: string }>;
  credentialStatus: {
    StatusList: {
      new (opts: { length: number }): {
        encode(): Promise<string>;
      };
    };
    createCredentialStatusPayload: (
      options: {
        id?: string;
        credentialSubject: {
          id?: string;
          type: string;
          statusPurpose: string;
          encodedList: string;
        };
      },
      keyPair: object,
      type?: string,
      cryptoSuite?: string,
    ) => Promise<object>;
  };
};

export const STATUS_LIST_URL = 'https://vpdf.hendrypoh.com/status/1.json';
export const STATUS_LIST_LENGTH = 131072;

async function main() {
  const keyPair = loadKeypair();
  const list = new credentialStatus.StatusList({ length: STATUS_LIST_LENGTH });
  const encodedList = await list.encode();
  const unsigned = await credentialStatus.createCredentialStatusPayload(
    {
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
  // createCredentialStatusPayload does not propagate `id` to the top-level VC
  // field; signW3C generates a urn:uuid unless a pre-existing id is present.
  // Set it explicitly so the hosted URL is preserved as the VC id.
  (unsigned as Record<string, unknown>).id = STATUS_LIST_URL;
  const result = await signW3C(unsigned, keyPair, 'ecdsa-sd-2023');
  if (result.error || !result.signed) throw new Error(result.error ?? 'signing failed');
  mkdirSync(join(process.cwd(), 'hosting', 'status'), { recursive: true });
  writeFileSync(
    join(process.cwd(), 'hosting', 'status', '1.json'),
    JSON.stringify(result.signed, null, 2) + '\n',
  );
  console.log('Wrote hosting/status/1.json');
}

if (process.argv[1]?.endsWith('create-status-list.ts')) main();
