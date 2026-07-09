# Project Brief: The Verifiable PDF — Bridging Human-Readable Documents and Verifiable Credentials

**Intended use of this document:** Context for a from-scratch brainstorm and build with Claude Code. It defines the problem, goal, and hard constraints. It deliberately does NOT prescribe the solution — explore the design space with me before we commit to an approach.

---

## 1. The problem

Verifiable Credentials (W3C VCDM 2.0) are JSON. Cryptographically strong, machine-verifiable — and completely alien to how humans actually handle documents.

In today's world, when people exchange "documents" — certificates, apostilles, invoices, official letters — they expect a **PDF**. A PDF can be opened anywhere, printed, emailed, attached, archived. Nobody emails a counterparty a `.json` file and expects them to know what to do with it. This is a real adoption barrier we see constantly: the trust layer speaks JSON, the human layer speaks PDF, and asking users to change which file format they live in is a losing battle.

So the friction is:
- **VC JSON** = verifiable, but not human-readable, not portable in human workflows. Recipients don't recognize it, can't open it, don't trust it.
- **PDF** = universally human-readable and portable, but carries no machine-verifiable trust. Anyone can forge or alter one.

Today these are two separate artifacts. We want one.

## 2. The end goal

**A single file that is simultaneously a normal PDF and a verifiable document.**

Concretely:
1. A user opens it in any ordinary PDF reader (Adobe, browser, phone preview) → it looks and behaves like a regular PDF. They can read it, print it, forward it.
2. The same file, dropped into the TrustVC verifier on **trustvc.io** (verifier already exists there and today accepts VC JSON files) → it verifies cryptographically: document integrity, document status, issuer identity.
3. When viewed as a plain PDF (outside any verifier), the document itself should carry a **visible cue/warning** that what you're looking at is *not verified in this view* — e.g., a printed notice like "This document is cryptographically verifiable. To verify, visit [verifier URL]. Viewing in a PDF reader does not constitute verification." The design of this cue is part of the brainstorm.

## 3. What we're building (deliverable outcome)

An end-to-end demonstrable flow:

**Issuance side — a simple frontend where:**
- A user inputs data via a form (we define the fields; think of a simple certificate-like document for the demo — exact document type TBD in brainstorm).
- We use a **fixed PDF layout/template** (one layout is fine for v1 — no template designer needed).
- On submit: the system generates the human-readable PDF from the data, creates and **signs a W3C VC using TrustVC** containing the same data, and produces the combined artifact — the "verifiable PDF" (or whatever this new file turns out to be — naming/extension is itself a brainstorm topic: is it `document.pdf`? something else that's still PDF-compatible?).
- User downloads this file.

**Verification side:**
- The file is dropped into the existing TrustVC verifier at trustvc.io and verifies. (Whatever changes the verifier needs to accept this file format are in scope — but the verification *logic* itself is TrustVC's existing engine, untouched.)

## 4. Hard constraints

1. **TrustVC is the trust engine.** Signing and verification go through the `@trustvc/trustvc` library (github.com/TrustVC/trustvc). We are not building or adopting another VC stack.
2. **Verifiable Documents only.** No Electronic Transferable Records (ETRs), no token registry, no title/ownership transfer.
3. **No blockchain.** Nothing on-chain. Issuer identity via `did:web` DNS-anchored identity; signing via TrustVC's supported non-chain proof suites; credential status either omitted/empty for v1 or a hosted status list — but nothing that requires a chain, a wallet, or gas.
4. **The verified truth is the credential, not the pixels.** Whatever design we land on must be honest about what the signature covers. If the visible PDF layer is not cryptographically bound to the VC, the verifier experience and the in-PDF warning must not imply otherwise. (Whether and how to bind the visual layer is a legitimate brainstorm topic — from "don't bind, render verified data in the verifier" to "hash the rendered pages into the VC before signing.")
5. **Fully client-side verification remains the norm.** The trustvc.io verifier runs in the browser today; the file format we design must be parseable/extractable in-browser.

## 5. Known technical context (verified by prior codebase exploration — treat as facts, not decisions)

- The TrustVC verifier frontend reads a dropped file as text and `JSON.parse`s it, then feeds the parsed object into `@trustvc/trustvc`'s `verifyDocument`. The dropzone does not enforce a file-type filter, so arbitrary files reach the parse step and currently fail there. The interception surface for a new carrier format is small and well-contained.
- `@trustvc/trustvc`'s verify layer operates on already-parsed document objects and returns structured per-element fragments (DOCUMENT_INTEGRITY, DOCUMENT_STATUS, ISSUER_IDENTITY). It never touches files — carrier format is purely an edge concern.
- TrustVC documents support a `renderMethod` concept for rendering verified credential data — relevant to how the verifier displays the verified result.
- **One promising lead (validated in a quick PoC, but not a committed decision):** the Factur-X / ZUGFeRD pattern from EU e-invoicing — embed the signed VC JSON inside the PDF as a PDF/A-3-style embedded file / Associated File. A round-trip PoC with `pdf-lib` (embedding, one API call) and `pdfjs-dist` (`getAttachments()`, browser-compatible extraction) worked: extracted JSON was deep-equal to the source, so signatures survive intact. Key ordering invariant if we go this way: **sign the VC first, then embed** — the PDF wrapper is not covered by the proof.
- Other directions that surfaced but weren't explored deeply: QR code printed on the PDF (full VC or retrieval link — works even for printed copies; precedent: Singapore HealthCerts), XMP metadata embedding, and the inverse (PDF as base64 attachment *inside* the VC — rejected earlier because the artifact users hold would still be a JSON file, which recreates the original problem).

## 6. Brainstorm agenda — questions I want to explore together

**The file format itself**
- Embedded attachment vs QR vs XMP vs hybrid (attachment + QR for print survivability)? What are the trade-offs for our constraints?
- What breaks the embedded payload in the wild? (Email gateways re-processing PDFs, "print to PDF", PDF optimizers/compressors, e-signing platforms flattening files.) How fragile is each approach?
- File naming and identity: does it stay `.pdf`? How does the verifier distinguish "PDF with credential" from "just a PDF" gracefully?

**The unverified-view warning**
- What does the visible cue look like on the fixed layout? Banner, footer, watermark, dedicated verification-instructions block with the verifier URL (and/or QR)?
- Honest wording: it must invite verification without implying the PDF view is worthless, and without implying it's verified when it isn't.

**Data ↔ layout ↔ credential binding**
- Single source of truth: form data → both the PDF layout and the VC `credentialSubject`. How do we guarantee they can't diverge at issuance?
- Do we attempt visual-layer binding in v1 (page hash in VC before signing — has a chicken-and-egg ordering problem to solve) or explicitly defer it and lean on the verifier rendering verified data?

**Issuance flow & signing (no-blockchain path)**
- Which TrustVC signing setup fits: did:web issuer, which proof suite, what to do about credentialStatus with no chain (empty status vs hosted status list)?
- Where does signing happen — needs a key, so presumably a small backend or a demo-grade in-browser key? What's acceptable for a demo vs a pilot?

**Verifier integration**
- Minimal change to the trustvc.io verifier to accept the file (detect PDF → extract → feed existing pipeline), and what the verified view should show (rendered credential + carrier disclaimer?).

**Scope shaping**
- What's the thinnest end-to-end slice that demos the full story (form → verifiable PDF → drop into verifier → green checks), and what do we consciously park?

## 7. Success criteria for v1

1. Form in, verifiable PDF out — one click, one file.
2. That file opens normally in at least: Adobe Acrobat Reader, Chrome/Edge built-in viewer, macOS Preview, and a mobile viewer — showing the document plus the not-verified-here cue.
3. The same file drops into the trustvc.io verifier and passes all applicable TrustVC verification fragments (integrity, status, issuer identity) with no changes to TrustVC's core verification logic.
4. A tampered copy (either edited credential payload, or — depending on chosen design — edited content) fails verification or is honestly surfaced as unverified content.
5. No blockchain, no ETR, no wallet anywhere in the flow.
