import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ATTACHMENT_NAME } from './appendAttachment.js';

/**
 * Extracts the embedded credential. Returns null if the PDF carries none.
 * Throws Error('EMBEDDED_CREDENTIAL_CORRUPTED') if present but not valid JSON.
 */
export async function extractVcAttachment(
  bytes: Uint8Array,
): Promise<{ vc: unknown; raw: Uint8Array } | null> {
  // pdfjs detaches the buffer it is given — always hand it a copy.
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const attachments = (await doc.getAttachments()) as Record<
      string,
      { filename: string; content: Uint8Array }
    > | null;
    if (!attachments) return null;
    const entry = Object.values(attachments).find((a) => a.filename === ATTACHMENT_NAME);
    if (!entry) return null;
    const raw = new Uint8Array(entry.content);
    try {
      return { vc: JSON.parse(new TextDecoder().decode(raw)), raw };
    } catch {
      throw new Error('EMBEDDED_CREDENTIAL_CORRUPTED');
    }
  } finally {
    await doc.destroy();
  }
}
