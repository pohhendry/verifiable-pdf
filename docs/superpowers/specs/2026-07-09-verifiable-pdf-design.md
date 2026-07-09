# Verifiable PDF — Design

**Date:** 2026-07-09
**Status:** Approved (brainstorm complete)
**Source brief:** `docs/verifiable-pdf-brief.md`

## 1. Problem & goal

Verifiable Credentials (W3C VCDM 2.0) are JSON — cryptographically strong, humanly alien. Humans exchange PDFs. Today these are two artifacts; we want one file that:

1. Opens as a normal PDF in any reader (Acrobat, Chrome, Preview, mobile).
2. Drops into the trustvc.io verifier and passes TrustVC verification (integrity, status, issuer identity) with TrustVC's verification logic untouched.
3. Visibly tells the reader that the PDF view itself is not verification, and where to verify.
4. **Covers the visual layer with the signature** — an attacker must not be able to keep the signed credential intact while re-typesetting or overlaying the visible document to display false information.

## 2. Decisions made (with rationale)

| Decision | Choice | Rationale |
|---|---|---|
| Audience / stakes | Internal proof-of-concept | De-risk the file format end-to-end; rough edges acceptable, verify story must be real |
| Infrastructure | New repo; reuse YOLK's proven identity recipe | New `did:web` on a new subdomain, same GitHub Pages + `signW3C` pattern as eguarantee-demo |
| Identity & status host | `vpdf.hendrypoh.com` (GitHub Pages) | Serves DID document, Bitstring status list, and custom JSON-LD context |
| Verifier | Fork the real trustvc.io verifier frontend, patch locally | Proves the real integration; patch is PR-shaped |
| Print story | Digital file only for v1 | QR / print survivability consciously parked; layout does **not** reserve QR space |
| Visual binding | **Required in v1** — byte-prefix binding via PDF incremental update (Approach A) | See §4; defeats the overlay attack without the chicken-and-egg problem |
| Demo document type | Certificate of completion | Neutral, universally understood, single-page fixed layout |
| credentialStatus | Hosted Bitstring status list on the subdomain | Real DOCUMENT_STATUS green check; revocation demo = flip a bit and push |
| File naming | Stays `.pdf` | A new extension breaks "opens anywhere"; detection is by content, not name |
| Notice placement | Top banner above the certificate art | User-selected from mockups; classification-marking treatment |

**Rejected alternatives for visual binding:**
- *Content-stream hashing* — survives file rewrites, but requires inventing a canonical "what counts as content" normalization; every gap (annotations, optional content groups) is an overlay loophole. The robustness win is illusory: real-world rewriters strip attachments anyway.
- *Rasterized pixel hashing* — pixel-identical re-rendering across browsers/GPUs/pdf.js versions is unreliable (anti-aliasing, font rasterization, canvas anti-fingerprinting noise); false tamper alarms on honest documents are unacceptable.

## 3. Architecture

Four components:

1. **Issuer app** (this repo): React form (Zod + react-hook-form, YOLK stack) + small Express backend holding the signing key. One request performs the whole issuance pipeline (§5). Runs locally for the PoC.
2. **Identity & status hosting**: GitHub Pages at `vpdf.hendrypoh.com` serving `/.well-known/did.json` (`did:web:vpdf.hendrypoh.com`), the Bitstring status list JSON, and the JSON-LD context for the `pdfBinding` term. Must be live even for local dev — `did:web` resolution happens over HTTPS.
3. **Verifier fork**: clone of the trustvc.io verifier frontend with an edge patch (§6). TrustVC's `verifyDocument` and all fragments untouched.
4. **The file format** (§4) — the actual deliverable.

Data flows one way from a single source: form data → (a) PDF layer and (b) `credentialSubject`, inside one backend request. They cannot diverge at issuance.

## 4. File format — anatomy of a Verifiable PDF

The file is and stays `certificate.pdf`.

```
bytes 0..N-1   Base PDF — the complete visual document
               (certificate + verification notice). SHA-256 of exactly
               these bytes is inside the signed VC.
bytes N..end   ONE incremental update, appended after signing:
               • embedded file "trustvc-credential.json" (the signed VC)
               • updated names tree + catalog, new xref, trailer with /Prev
```

PDF incremental updates (core spec since PDF 1.4) append objects without altering any prior byte, so the base PDF sits verbatim at the front of the final file. Every reader renders the whole file as one ordinary PDF; the attachment is invisible except in attachment panels (Factur-X precedent).

The attachment's **well-known filename** `trustvc-credential.json` is the detection marker distinguishing "Verifiable PDF" from "PDF that happens to have an attachment."

Inside the VC, alongside the certificate data:

```json
"pdfBinding": {
  "digest": "<sha256-hex-of-base-pdf-bytes>",
  "byteLength": N
}
```

Both values sit under the TrustVC signature (ECDSA-SD-2023, same suite as YOLK). The `pdfBinding` term is defined in the custom JSON-LD context hosted on the subdomain. Exact property naming may be refined at implementation; the shape (digest + byteLength, signed) is fixed.

**Ordering invariants (load-bearing):**
1. Hash the base PDF **before** signing (digest goes into the VC).
2. Sign **before** embedding (the PDF wrapper is not covered by the proof; the prefix is covered via the digest).

**Tamper matrix:**

| Attack | Caught by |
|---|---|
| Edit the credential JSON inside the file | TrustVC DOCUMENT_INTEGRITY fails |
| Alter visible bytes (re-save, edit text) | Prefix hash mismatch → "visual layer altered" |
| Append an overlay as a further incremental update | Prefix hash passes, but verifier flags "modified after signing" and renders only the signed prefix |
| Swap in a credential from another document | That VC's digest won't match this file's prefix |

## 5. Issuance flow

Form fields (certificate of completion): recipient name; course/programme title; completion date; award/grade (optional); certificate ID (auto-generated, `VPDF-2026-#####`); issuing organisation (prefilled). Live preview while typing (YOLK pattern).

On submit, one backend request, in this exact order:

```
form data (single source of truth)
  1. Render base PDF   pdf-lib: fixed A4 landscape certificate layout
                       + top-banner verification notice; fonts embedded
  2. Hash              SHA-256 over the exact bytes → digest, byteLength
  3. Assemble VC       credentialSubject = form data
                       + pdfBinding { digest, byteLength }
                       + credentialStatus → status list on vpdf.hendrypoh.com
                       + issuer did:web:vpdf.hendrypoh.com
  4. Sign              @trustvc/trustvc signW3C, ECDSA-SD-2023, key server-side
  5. Append            incremental-update appender adds signed VC as
                       trustvc-credential.json — bytes 0..N untouched
  6. Self-check        re-read produced file: extract VC, verify, hash prefix,
                       compare. The issuer never ships a file it cannot verify.
  7. Return            certificate.pdf → browser download
```

Cross-run determinism is **not** required — we hash whatever bytes step 1 produced this time. pdf-lib's output variability is irrelevant.

**Step 5 is the spike and is built first** (the only novel component). Plan A: hand-rolled appender for the well-bounded "add one embedded file" case (new stream object, filespec, names tree, catalog update, xref section, trailer with `/Prev`). Plan B: `mupdf.js`, which supports incremental saves. Spike acceptance: append → opens in Acrobat/Chrome/Preview → `pdfjs getAttachments()` extraction deep-equals source → prefix bytes byte-identical.

**Status list:** pre-allocated on the subdomain; each credential gets an index at issuance (no write-back for the PoC). Revocation demo = flip the bit in the hosted JSON, push, re-verify.

## 6. Verification flow (verifier fork patch)

All at the edge, before TrustVC's engine:

1. **Detect.** Dropzone reads bytes first. `%PDF-` magic → PDF path; otherwise existing JSON path, byte-for-byte unchanged behavior for VC JSON files.
2. **Extract.** `pdfjs getAttachments()` → `trustvc-credential.json`. Outcomes: found → parse and continue; no credential → graceful "This is a regular PDF — no embedded credential found"; invalid JSON/VC → "Embedded credential is corrupted."
3. **Verify credential.** Parsed VC → the same `verifyDocument` call as today. Fragments returned untouched: DOCUMENT_INTEGRITY, DOCUMENT_STATUS, ISSUER_IDENTITY.
4. **Verify visual layer** (verifier-side addition, PDF path only). Read `pdfBinding` from the verified VC → WebCrypto SHA-256 over `fileBytes.slice(0, byteLength)` → compare digest. Then scan past `byteLength`: exactly one incremental update (ours) expected; more → "file was modified after signing" warning even when the prefix hash passes.
5. **Render the verified view.** `fileBytes.slice(0, byteLength)` as a blob, rendered in the results page (pdf.js canvas or iframe blob URL), captioned "This is the document as signed by the issuer." This neuters the overlay attack: the verifier displays only what the signature covers.

**Results UI:** the existing three TrustVC rows plus one visually-distinguished carrier-level row:

```
✓ Document integrity        (TrustVC)
✓ Document status           (TrustVC)
✓ Issuer identity           (TrustVC)
✓ Visual layer integrity    (carrier check — signed PDF bytes match)
```

If row 4 fails while 1–3 pass: explicit message "The credential is authentic, but the visible document has been altered — trust only the verified data below," and the verifier does **not** render the prefix as truth; it shows the failure state plus the verified `credentialSubject` as data.

## 7. Verification notice (in-PDF cue)

**Placement:** thin top banner above the certificate art (user-selected from three mockups; footer strip and boxed verification panel rejected). Muted palette so it reads as a document control marking, not decoration.

**Wording (draft, tune at implementation without weakening honesty):**

> 🛡 Digitally verifiable document. Viewing or printing this PDF does not verify it. To check authenticity, drop this file into the verifier at trustvc.io. Certificate ID: VPDF-2026-#####

Honesty requirements the wording must keep: invites verification; does not imply the PDF view is worthless; does not imply the PDF view is verified.

## 8. Error handling

- **Issuance:** Zod form validation; pipeline self-check (step 6) blocks shipping any file the issuer cannot itself verify.
- **Verifier:** distinct honest messages for — regular PDF without credential; corrupted attachment; valid credential + prefix mismatch; extra incremental updates. TrustVC's own failure modes (bad signature, revoked, unresolvable DID) surface as today.

## 9. Testing

- **Spike unit tests:** append → `pdfjs` parse-back → attachment deep-equals source VC; prefix bytes byte-identical; file parses cleanly.
- **Tamper suite (automated):** the four attack rows in §4, each asserting the specific check that must fail.
- **Manual viewer checklist:** Acrobat Reader, Chrome built-in viewer, macOS Preview, one mobile viewer — opens, renders, prints (success criterion 2 of the brief).
- **End-to-end demo script:** form → download → drop into patched verifier → four green rows → flip status bit → re-verify → status fails.

## 10. Scope

**In v1:** issuer app; `vpdf.hendrypoh.com` (DID doc + status list + JSON-LD context); verifier fork patch; the prefix-bound file format; tests above.

**Consciously parked:** QR / print survivability (no reserved layout space); template designer (one fixed layout); in-wild robustness against email gateways / optimizers / e-sign flattening (documented as known fragility of all embedded-payload approaches, not mitigated); submitting the verifier patch upstream (patch is PR-shaped; submitting is a separate decision); production key management.

## 11. Success criteria (from the brief, unchanged)

1. Form in, verifiable PDF out — one click, one file.
2. File opens normally in Acrobat, Chrome/Edge viewer, macOS Preview, and a mobile viewer, showing the document plus the notice.
3. Same file passes all applicable TrustVC fragments in the (patched) trustvc.io verifier with no changes to TrustVC's core verification logic.
4. Tampered copies fail as per the tamper matrix (§4).
5. No blockchain, no ETR, no wallet anywhere.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Incremental-update appender harder than expected | Built first as a spike; `mupdf.js` fallback; content-stream hashing (Approach B) only as last-resort redesign |
| ECDSA-SD-2023 selective-disclosure mechanics leave `pdfBinding` unprotected unless mandatory | Tamper suite includes editing `pdfBinding` specifically; if needed, declare it a mandatory pointer at signing |
| Verifier repo awkward to run locally | Fallback: minimal harness mimicking its exact parse path (explicitly second choice; real fork is the target) |
| `did:web`/status list must be publicly hosted before end-to-end works | Subdomain set up early, right after the spike |
