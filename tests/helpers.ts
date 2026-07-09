import { PDFDocument } from 'pdf-lib';

export async function makeBasePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  page.drawText('Hello base PDF', { x: 50, y: 350, size: 24 });
  return doc.save({ useObjectStreams: false });
}
