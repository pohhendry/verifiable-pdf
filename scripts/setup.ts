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
  // Use the Node 22 binary path explicitly (from NVM)
  const node22Path = '/Users/dryhen/.nvm/versions/node/v22.23.1/bin/node';
  const rawOut = execFileSync(node22Path, [join(process.cwd(), 'scripts', 'gen-keypair.cjs')], {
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
