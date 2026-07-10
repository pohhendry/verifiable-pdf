import { Router, type Request, type Response } from 'express';
import { certificateSchema } from '../../src/certificateSchema.js';
import { renderCertificate } from '../../src/pdf/renderCertificate.js';
import { appendVcAttachment } from '../../src/pdf/appendAttachment.js';
import { checkCarrier, digestHex } from '../../src/pdf/verifyCarrier.js';
import { assembleVC } from '../../src/vc/assembleVC.js';
import { signVC } from '../services/signVC.js';
import { nextIssuance } from '../services/counter.js';

const router = Router();

router.post('/issue', async (req: Request, res: Response) => {
  const parsed = certificateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input', issues: parsed.error.issues });
    return;
  }
  try {
    const { certificateId, statusIndex } = nextIssuance();
    const data = { ...parsed.data, certificateId };
    // 1. render → 2. hash → 3. assemble → 4. sign → 5. append → 6. self-check
    const basePdf = await renderCertificate(data);
    const digest = await digestHex(basePdf);
    const unsigned = assembleVC(data, { digest, byteLength: basePdf.length }, statusIndex);
    const signed = await signVC(unsigned);
    const vcBytes = new TextEncoder().encode(JSON.stringify(signed, null, 2));
    const finalPdf = await appendVcAttachment(basePdf, vcBytes);
    const check = await checkCarrier(finalPdf);
    if (!check.hasCredential || !check.visualLayerIntact || check.modifiedAfterSigning) {
      throw new Error(`self-check failed: ${JSON.stringify({ ...check, baseBytes: undefined, raw: undefined, vc: undefined })}`);
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="certificate-${certificateId}.pdf"`);
    res.send(Buffer.from(finalPdf));
  } catch (err) {
    console.error('Issuance error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Issuance failed' });
  }
});

export default router;
