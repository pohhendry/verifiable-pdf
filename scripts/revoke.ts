// scripts/revoke.ts
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createRequire } from 'module';
import { loadKeypair } from '../server/services/signVC.js';
import { STATUS_LIST_LENGTH } from './create-status-list.js';

const _require = createRequire(import.meta.url);
const { signW3C, credentialStatus } = _require('@trustvc/trustvc') as {
  signW3C: (
    credential: object,
    keyPair: object,
    cryptoSuite?: string,
  ) => Promise<{ signed?: object; error?: string }>;
  credentialStatus: {
    StatusList: {
      decode(opts: { encodedList: string }): Promise<{
        setStatus(index: number, status: boolean): void;
        encode(): Promise<string>;
      }>;
    };
  };
};

async function main() {
  const index = Number(process.argv[2]);
  const restore = process.argv.includes('--restore');
  if (!Number.isInteger(index) || index < 0 || index >= STATUS_LIST_LENGTH) {
    console.error('Usage: npx tsx scripts/revoke.ts <statusListIndex> [--restore]');
    process.exit(1);
  }
  const path = join(process.cwd(), 'hosting', 'status', '1.json');
  const current = JSON.parse(readFileSync(path, 'utf-8'));
  const list = await credentialStatus.StatusList.decode({
    encodedList: current.credentialSubject.encodedList,
  });
  list.setStatus(index, !restore);
  const unsigned = {
    ...current,
    credentialSubject: {
      ...current.credentialSubject,
      encodedList: await list.encode(),
    },
  };
  delete unsigned.proof;
  const keyPair = loadKeypair();
  const result = await signW3C(unsigned, keyPair, 'ecdsa-sd-2023');
  if (result.error || !result.signed) throw new Error(result.error ?? 'signing failed');
  writeFileSync(path, JSON.stringify(result.signed, null, 2) + '\n');
  console.log(`Index ${index} ${restore ? 'restored' : 'REVOKED'}. Push hosting/ to publish.`);
}

main();
