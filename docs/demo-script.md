# Verifiable PDF — Demo Script

## Setup
- Issuer: `cd ~/projects/verifiable-pdf && npm run dev` → http://localhost:5173
- Verifier fork: `cd ~/Git/trustvc-website && npm run dev`

## The happy path (2 min)
1. Fill the form, click **Issue verifiable PDF** — one click, one file.
2. Open the download in Preview/Acrobat/Chrome: a normal certificate with the top-banner notice. Print it — normal printout.
3. Drop the same file into the verifier: three TrustVC greens (integrity, status, issuer) + green **Visual layer integrity** carrier row + the signed document rendered by the verifier itself.

## Tamper demos (`node --import tsx/esm scripts/make-tamper-samples.ts samples/certificate.pdf`)
| Drop | Story |
|---|---|
| `tampered-visual.pdf` | Someone edited the visible document → red visual-layer row |
| `tampered-credential.pdf` | Someone edited the embedded credential → TrustVC DOCUMENT_INTEGRITY fails |
| `tampered-overlay.pdf` | Overlay appended after signing → "modified after signing"; verifier still shows only the signed view |
| `tampered-swap.pdf` | Credential from another document → digest mismatch |

## Revocation demo
1. Note the certificate's `statusListIndex` (in the embedded credential / issuance order).
2. `node --import tsx/esm scripts/revoke.ts <index>` → commit + push `hosting/` → wait for Pages deploy.
3. Re-drop the file: DOCUMENT_STATUS fails. Restore: `node --import tsx/esm scripts/revoke.ts <index> --restore`.

## Viewer checklist (success criterion 2)
- [ ] Adobe Acrobat Reader  - [ ] Chrome built-in viewer  - [ ] macOS Preview  - [ ] iOS/Android viewer
Each: opens, renders certificate + notice, prints.
