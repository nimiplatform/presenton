# Presenton 0.9.13 for Nimi

- The slide workspace now follows the active account when the PC connection changes.

# Presenton 0.9.12 for Nimi

- Choose a model in Nimi Center from the presentation editor.
- Keep pending edits visible when reconnecting to the PC workspace.
- Access the same presentations in the Web client with your Nimi account and PC.

# 0.9.12-beta.1 — Upstream Presenton refresh, bilingual storefront & PC workspace provider

- Syncs upstream Presenton (`presenton/presenton` `main` through `95964559`), bringing the two-stage template-first outline workflow, built-in template cloning into editable custom templates, refined editor motion/settings dialogs, and updated Next.js/export runtime dependencies.
- Upgrades Nimi platform packages to the published `pre` cohort (`@nimiplatform/app-tools` `0.16.0-rc.15`, `@nimiplatform/sdk` `^0.24.0-rc.11`, `@nimiplatform/kit` `^0.24.0-rc.18`, `electron` `^45.4.1`) with zero local tarball overrides and deterministic bounded Deflate `.nimiapp` packaging.
- Adds the PC workspace Integration provider (`io.github.nimiplatform.presenton.workspace.v1`) so future admitted remote Web or mobile clients can access the PC presentation library, editing, and PDF/PPTX export with explicit Home permission grants. (Hosted Web is not published in this native release.)
- Adds bilingual (`en` / `zh`) storefront metadata, highlights, localized user introductions (`NIMI_APP.md` / `NIMI_APP.zh.md`), and real product screenshots for Nimi Home and `nimi.ai`.

# 0.9.11-beta.10 — Preserve the selected slide language

The prepare endpoint previously cleared the selected language before final
slide generation. Installed beta.9 showed Chinese in outline review but saved
an empty language and produced an English first slide. This is an App request
and persistence defect, not solely a model-quality finding.

Final preparation now receives the current outline language choice and retains
the stored choice when no change is supplied. Selecting Auto explicitly asks
generation to follow the reviewed outline. Regression checks cover preservation,
changing a prior choice and selecting Auto. Type checking and the complete App
suite pass: 13 repository, 905 backend and 65 renderer tests (983 total).

In the real Desktop-supervised development App on Windows, an English outline
was changed to Chinese before Continue. The observed prepare request and saved
presentation both retained `Chinese (Simplified - 中文, 汉语)`. Both generated
slides use Chinese and remained after a reload. The original output is retained
in presentation `6ed1bd13-8fe4-4024-9f7e-a33a551163cb`: its oversized first
heading and unsupported Chinese transliteration of He Lan still require
editorial correction, so this is language-transfer acceptance, not a claim of
perfect generated content. The full Windows production build and pack pass,
including the actual packaged Next resources starting outside the checkout.
The annotated v0.9.11-beta.10 tag points to tested source 0dddaed9. Both targets
are [published immutably](https://github.com/nimiplatform/presenton/releases/tag/v0.9.11-beta.10),
and exact package bytes, source licenses and build provenance passed Registry
preparation. The verified original Windows package is ready under
`.nimi/local/published-beta10/`. [Candidate #103](https://github.com/nimiplatform/nimi-app-registry/pull/103)
replaces withdrawn #101. On October 14 the user approved the existing
dual-platform beta candidate; finalization passed and #103 merged. Installed
Nimi 0.2.4 downloaded and installed the original Catalog Windows package after
the slow-transfer queue completed. Home launched its distinct Catalog
release-directory Host with Nimi Access ready. A fresh two-page Simplified
Chinese task completed its outline, final slides and imagery. The title was
saved as `Catalog 资料整理验收`, presentation
`8fc3d6e9-3700-45c2-9ab1-e377e23ca300`. Normal close and Home relaunch restored
both pages, title and image on a new renderer port (56565 to 65251).
Fresh Windows Catalog download/install, real generation and persistence pass.
The actual output remains unedited: headings exceeded the requested short
length and the template added a summary column; this does not certify output
quality. No previous Catalog installation existed on this machine, so a Catalog
N-to-N+1 update was not run. Imported upgrade/export results below retain their
separate scope and were not relabeled as Catalog export tests.

On October 14, final installed Nimi 0.2.4 updated the imported beta.9 App to
the exact published beta.10 Windows archive (SHA-256
`9963d8966fa156969e24c81093e6564186418839aa341635f86874e4ff72ccc6`).
Home launched its new release-directory Host, and the prior Q58 deck survived.
A fresh English two-slide outline was changed to Simplified Chinese in review.
The installed database retained `Chinese (Simplified - 中文, 汉语)` after
Continue, and both final slides use Chinese. The title was saved as
`Cedar Q58｜安装版中文验收`, presentation
`386a02c5-3934-4d29-add0-a5e0b81d53d0`. Normal close and Home relaunch restored
both pages, the title and the generated image on the new renderer port.
This passes the installed language-transfer and data-retention checks.
The raw output is preserved: headings wrap densely, some labels overlap, and
the English outline expanded supplied facts into unsupported descriptions.
Generated layout/content quality is not claimed as passing. Earlier beta.9
native PDF/PPTX export evidence remains applicable to the unchanged export path;
these exports were not repeated for beta.10.

# 0.9.11-beta.9 — Complete Windows renderer dependencies

Uses a hoisted dependency layout with the unchanged frozen package versions.
The previous Windows package flattened Next's pnpm links and failed to resolve
`@swc/helpers/_/_interop_require_default` outside the checkout. Development now
resolves Next from its package, and production packaging starts a copy of the
actual standalone resources in an isolated temporary directory. This check
reproduced the beta.8 failure and passes on the corrected Windows package.

Type checking, 13 repository tests, 903 backend tests and 65 renderer tests pass.
The Windows production build and package complete successfully. Through the
existing Desktop-supervised development registration and its own CDP target,
the saved five-slide Chinese deck, generated image and selected notebook icon
reopened successfully. Earlier AI generation, editing and PDF/PowerPoint export
evidence below retains its stated scope and content-quality limitations.
On October 14, Home imported the complete Windows beta.9 package from bc15fb2b
and launched it against installed Nimi 0.2.4-rc.1. The isolated installed
workspace opened correctly; the original development workspace remains intact.
A new two-slide Chinese Q58 request completed outline and slide generation.
Renaming saved successfully. Native PDF and PowerPoint export produced
`.nimi/local/windows-installed-beta9.pdf` (235437 bytes, two 960-by-540 pages)
and `.pptx` (113515 bytes, two slides, valid ZIP CRC). Both PDF pages were
rendered and visually checked; Chinese glyphs and layout remain readable.
Poppler reported a Type 3 glyph bounding-box warning without an observed
rendering defect. PowerPoint desktop rendering was not tested. Normal close
and Home relaunch restored the renamed deck and both pages.

The generated first page used English despite the selected Chinese language;
its original output is retained. Subsequent investigation found the App clearing
the selected language in preparation; see the beta.10 repair above. The second
page preserved the supplied Chinese collection rules. This bounded installation
and export acceptance does not certify generated content. The annotated
v0.9.11-beta.9 tag points to the tested implementation. The [formal release](https://github.com/nimiplatform/presenton/releases/tag/v0.9.11-beta.9)
is immutable and published for both platforms. Exact published packages, source
licenses and build provenance passed Registry preparation; [candidate #101](https://github.com/nimiplatform/nimi-app-registry/pull/101)
replaced #96 and was withdrawn in favor of beta.10 candidate #103. Human
admission and Catalog installation remain pending.

# 0.9.11-beta.8 — Windows presentation workflows

Adds Windows build targets, native resource paths and the packaged Python executable suffix. Fixes the reproduced Python startup deadlock, Windows drive-path handling, download URL separators and npm launcher invocation. The Host supplies Next's private backend-state path explicitly; production tracing excludes development state and packaging rejects its presence. Optional JavaScript/CSS debugging source maps are omitted from resources to fit GitHub's per-asset limit. Uses public SDK 0.21.0, Kit/native 0.19.3 and App Tools 0.12.2. Packaged API startup and supervised five-slide Chinese AI generation, editing, reload, PDF/PPTX export and real generated-image replacement passed within the documented scope. The publisher's safety declaration is present.

Failed outlines now retain their error and complete generation settings. Reopening restores the selected language and slide count without rerunning a failed model request; a visible Try again action creates a separate attempt. Continue remains disabled until a valid outline is ready. Safe structured-output diagnostic categories from Nimi are preserved without copying model content or private provider details.

The fixed-count outline prompt now states the unchanged character limits that previously caused Chinese output rejection. Layout selection sees the actual template schema and prioritizes available facts over fixed decorative slots. Exhausted template validation no longer triggers whole-presentation stream retries. Image/icon pickers remain centered, and icon retrieval preserves its typed failure. Raw AI content still needs human review: the retained draft includes unsupported factual inferences and fixed-frame overflow; a separate manually edited copy demonstrates correction and export. With Nimi 0.2.3-rc.2's provider transport batching repair, real `text-embedding-v4` icon retrieval returned 40 results; selecting, saving, reopening and exporting the chosen notebook icon passed. The App's embedding inputs and provider-independent batching remain unchanged.

# Nimi release 0.9.11-beta.7 — Durable generated images

The supervised Host now keeps generated App asset references relative to its renderer proxy. AI-edited slide images no longer persist the ephemeral renderer port and remain loadable after a new App process starts. Public Kit/native 0.19.2 and protected Runtime identity checks remain unchanged.

# Nimi release 0.9.11-beta.6 — Source Runtime support for Catalog Apps

Updates the frozen public npm dependency to Kit/native 0.19.2. The installed App keeps its published native carrier and can connect to a source-development Runtime when launched through Home. Native peer identity checks and Runtime-owned installed-source, session and App Access admission remain mandatory. Production Runtime trust remains unchanged; invalid source Runtime observations fail closed without fallback. SDK 0.21.0, App Tools 0.12.0 and the existing App business workflows are retained.

# Nimi release 0.9.11-beta.5

Presenton now consumes the published Nimi SDK 0.21.0, Kit 0.19.0, App Tools 0.12.0 and Nimi Coding 0.6.5 with frozen public npm dependencies. Icon and document retrieval carry their actual document or query embedding purpose. Fresh build hosts bootstrap the required Python toolchain.

The macOS packager bounds signing discovery while retaining strict signature verification. The App retains its beta update channel and declares macOS arm64. Public admission records publisher claims and build provenance; it does not certify AI output or unexecuted workflows.

Structured slide generation and editing request strict Runtime JSON shape validation. The App validates the complete original template, including length budgets, before composition or persistence and gives the model bounded correction feedback. Model JSON becomes ordinary nested data before slide composition, preventing the attributed-container copy failure. Production builds restore Next.js generated development declarations after creating the standalone renderer.

The business proxy permits long structured-text and media operations within a finite ten-minute budget, replacing Next.js's thirty-second default. Desktop-supervised generation completed a saved two-slide deck with new generated images; final PDF and PowerPoint export were exercised on macOS.
