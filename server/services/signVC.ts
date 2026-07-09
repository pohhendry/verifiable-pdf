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
