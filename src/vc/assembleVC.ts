import type { CertificateData } from '../certificateSchema.js';

const STATUS_LIST_URL = 'https://vpdf.hendrypoh.com/status/1.json';

export function assembleVC(
  data: CertificateData,
  binding: { digest: string; byteLength: number },
  statusIndex: number,
  issuerDid = 'did:web:vpdf.hendrypoh.com',
) {
  const subject: Record<string, unknown> = {
    type: ['CompletionCertificate'],
    recipientName: data.recipientName,
    courseTitle: data.courseTitle,
    completionDate: data.completionDate,
    certificateId: data.certificateId,
    organisation: data.organisation,
  };
  if (data.award !== undefined) subject.award = data.award;

  return {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      { '@vocab': 'https://vpdf.hendrypoh.com/vocab#' },
    ],
    type: ['VerifiableCredential'],
    issuer: issuerDid,
    validFrom: `${data.completionDate}T00:00:00Z`,
    credentialStatus: {
      id: `${STATUS_LIST_URL}#${statusIndex}`,
      type: 'BitstringStatusListEntry',
      statusPurpose: 'revocation',
      statusListIndex: String(statusIndex),
      statusListCredential: STATUS_LIST_URL,
    },
    credentialSubject: subject,
    pdfBinding: { digest: binding.digest, byteLength: binding.byteLength },
  };
}
