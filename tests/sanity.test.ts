import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';

describe('toolchain sanity', () => {
  it('pdf-lib creates a document', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([600, 400]);
    const bytes = await doc.save({ useObjectStreams: false });
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-');
  });
});
