import { useState } from 'react';
import { certificateSchema, type CertificateFormData } from './certificateSchema.js';

const EMPTY: CertificateFormData = {
  recipientName: '',
  courseTitle: '',
  completionDate: '',
  award: undefined,
  organisation: 'Verifiable PDF Demo Institute',
};

const NOTICE =
  'Digitally verifiable document. Viewing or printing this PDF does not verify it. ' +
  'To check authenticity, drop this file into the verifier at trustvc.io.';

export default function App() {
  const [form, setForm] = useState<CertificateFormData>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = certificateSchema.safeParse(form);

  const set = (k: keyof CertificateFormData) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const setOpt = (k: keyof CertificateFormData) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value || undefined }));

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.success ? parsed.data : form),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Server error ${res.status}`);
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'certificate.pdf';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Issuance failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <section className="pane form-pane">
        <h1>Issue a Verifiable PDF</h1>
        <label>Recipient name<input value={form.recipientName} onChange={set('recipientName')} /></label>
        <label>Course title<input value={form.courseTitle} onChange={set('courseTitle')} /></label>
        <label>Completion date<input type="date" value={form.completionDate} onChange={set('completionDate')} /></label>
        <label>Award (optional)<input value={form.award ?? ''} onChange={setOpt('award')} /></label>
        <label>Organisation<input value={form.organisation} onChange={set('organisation')} /></label>
        <button disabled={!parsed.success || busy} onClick={issue}>
          {busy ? 'Signing…' : 'Issue verifiable PDF'}
        </button>
        {error && <p className="error">{error}</p>}
      </section>
      <section className="pane preview-pane">
        <div className="banner">🛡 {NOTICE}</div>
        <div className="cert">
          <div className="cert-title">CERTIFICATE OF COMPLETION</div>
          <div className="cert-org">{form.organisation || '—'}</div>
          <div className="cert-awarded">This certificate is awarded to</div>
          <div className="cert-name">{form.recipientName || '—'}</div>
          <div className="cert-awarded">for successfully completing</div>
          <div className="cert-course">{form.courseTitle || '—'}</div>
          <div className="cert-meta">
            {[form.completionDate && `Completed ${form.completionDate}`, form.award].filter(Boolean).join(' · ')}
          </div>
        </div>
      </section>
    </div>
  );
}
