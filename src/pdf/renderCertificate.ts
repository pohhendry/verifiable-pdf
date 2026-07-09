import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import type { CertificateData } from '../certificateSchema.js';

const W = 841.89; // A4 landscape (pt)
const H = 595.28;
const BANNER_H = 34;

const INK = rgb(0.16, 0.16, 0.16);
const GOLD = rgb(0.54, 0.43, 0.18);
const MUTED = rgb(0.4, 0.4, 0.4);
const BANNER_BG = rgb(0.957, 0.945, 0.91);
const BANNER_LINE = rgb(0.847, 0.812, 0.682);
const BANNER_INK = rgb(0.42, 0.39, 0.31);

function centered(page: ReturnType<PDFDocument['addPage']>, text: string, y: number, font: PDFFont, size: number, color = INK) {
  const x = (W - font.widthOfTextAtSize(text, size)) / 2;
  page.drawText(text, { x, y, size, font, color });
}

export async function renderCertificate(data: CertificateData, verifierUrl = 'trustvc.io'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setProducer('verifiable-pdf-poc');
  const page = doc.addPage([W, H]);
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const timesItalic = await doc.embedFont(StandardFonts.TimesRomanItalic);

  // Top banner — the verification notice (verbatim wording, spec §7)
  page.drawRectangle({ x: 0, y: H - BANNER_H, width: W, height: BANNER_H, color: BANNER_BG });
  page.drawLine({ start: { x: 0, y: H - BANNER_H }, end: { x: W, y: H - BANNER_H }, thickness: 0.75, color: BANNER_LINE });
  const notice =
    `Digitally verifiable document. Viewing or printing this PDF does not verify it. ` +
    `To check authenticity, drop this file into the verifier at ${verifierUrl}. ` +
    `Certificate ID: ${data.certificateId}`;
  page.drawText(notice, { x: 24, y: H - BANNER_H + 12, size: 8.5, font: helv, color: BANNER_INK });

  // Double border below the banner
  const top = H - BANNER_H - 18;
  page.drawRectangle({ x: 30, y: 30, width: W - 60, height: top - 30, borderColor: GOLD, borderWidth: 2 });
  page.drawRectangle({ x: 36, y: 36, width: W - 72, height: top - 42, borderColor: GOLD, borderWidth: 0.75 });

  centered(page, 'CERTIFICATE OF COMPLETION', top - 80, timesBold, 30, GOLD);
  centered(page, data.organisation.toUpperCase(), top - 105, helv, 11, MUTED);
  centered(page, 'This certificate is awarded to', top - 160, timesItalic, 13, MUTED);
  centered(page, data.recipientName, top - 195, timesItalic, 28);
  centered(page, 'for successfully completing', top - 230, timesItalic, 13, MUTED);
  centered(page, data.courseTitle, top - 260, times, 18);
  const meta = [`Completed ${data.completionDate}`, data.award, data.certificateId].filter(Boolean).join('  ·  ');
  centered(page, meta, top - 290, helv, 10, MUTED);

  // Signature lines
  for (const [x, label] of [[170, 'Programme Director'], [W - 330, 'Registrar']] as const) {
    page.drawLine({ start: { x, y: 95 }, end: { x: x + 160, y: 95 }, thickness: 0.75, color: INK });
    page.drawText(label, { x: x + 80 - helv.widthOfTextAtSize(label, 9) / 2, y: 82, size: 9, font: helv, color: MUTED });
  }

  return doc.save({ useObjectStreams: false });
}
