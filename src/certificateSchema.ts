import { z } from 'zod';

export const certificateSchema = z.object({
  recipientName: z.string().min(1).max(120),
  courseTitle: z.string().min(1).max(160),
  completionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  award: z
    .string()
    .max(60)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  organisation: z.string().min(1).max(120),
});

export type CertificateFormData = z.infer<typeof certificateSchema>;
export type CertificateData = CertificateFormData & { certificateId: string };
