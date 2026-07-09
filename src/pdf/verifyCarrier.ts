import { appendVcAttachment } from './appendAttachment.js';
import { extractVcAttachment } from './extractAttachment.js';
import { createHash } from 'crypto';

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
  // Use Node's crypto for Node environments, WebCrypto for browsers
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const d = await globalThis.crypto.subtle.digest('SHA-256', bytes as any);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    // Node.js fallback
    return createHash('sha256').update(Buffer.from(bytes as any)).digest('hex');
  }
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
