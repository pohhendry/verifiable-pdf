import { describe, it, expect } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderCertificate } from '../src/pdf/renderCertificate.js';
import { certificateSchema } from '../src/certificateSchema.js';

const DATA = {
  recipientName: 'Jane Tan Wei Ling',
  courseTitle: 'Advanced Digital Trust Engineering',
  completionDate: '2026-06-15',
  award: 'Distinction',
  certificateId: 'VPDF-2026-00001',
  organisation: 'Verifiable PDF Demo Institute',
};

async function extractText(bytes: Uint8Array): Promise<string> {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    return content.items.map((i: any) => i.str).join(' ');
  } finally {
    await doc.destroy();
  }
}

describe('renderCertificate', () => {
  it('renders all fields and the verbatim notice', async () => {
    const bytes = await renderCertificate(DATA);
    const text = await extractText(bytes);
    expect(text).toContain('Jane Tan Wei Ling');
    expect(text).toContain('Advanced Digital Trust Engineering');
    expect(text).toContain('VPDF-2026-00001');
    expect(text).toContain('Viewing or printing this PDF does not verify it');
    expect(text).toContain('trustvc.io');
  });

  it('uses a classic xref table (no object streams)', async () => {
    const bytes = await renderCertificate(DATA);
    const tail = new TextDecoder('latin1').decode(bytes.slice(-400));
    expect(tail).toContain('trailer'); // classic table has a trailer keyword
  });

  it('schema rejects a bad date and accepts good data', () => {
    const { certificateId, ...form } = DATA;
    expect(certificateSchema.safeParse(form).success).toBe(true);
    expect(certificateSchema.safeParse({ ...form, completionDate: '15/06/2026' }).success).toBe(false);
  });
});
