> **Independent Nimi adaptation** of [presenton/presenton](https://github.com/presenton/presenton)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/presenton/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Presenton on Nimi

Presenton keeps its Next.js slide editor, Python presentation workflows, templates,
document import, and PDF/PPTX export. Nimi supplies App authorization, AI model
configuration, text and image generation, and embeddings through its public
App Tools, SDK and Kit packages.

Based on [Presenton](https://github.com/presenton/presenton). The [Apache-2.0 license](LICENSE) and [NOTICE](NOTICE) apply. See [Make your first presentation](NIMI_APP.md) to start a deck.

## Development

Use Node.js 24.24.0 or later in the 24.x series, pnpm 10.34.9, Python 3.11 via uv and Nimi Home with Developer Mode enabled.

```sh
pnpm install --frozen-lockfile
pnpm setup:backend
pnpm setup:export
pnpm exec nimi-app check
pnpm dev
```

The desktop host starts the Python service. The export setup installs the export engine and its matching Chromium. Keep the desktop app running for `pnpm dev:web` or `pnpm dev:mobile`. Grant access to the workspace in Home. Configure stock imagery, web search and community access on the PC.

Run `pnpm test` to check the host, renderer and backend. Build a web release with `pnpm build:web:release`. To continue in an existing workspace, run `pnpm exec nimi-app dev --list-registrations` and use `pnpm exec nimi-app dev --resume <selector>` with a current selector.

## Choose models

Use the Nimi button at the edge of the window. When you change the writing model, the editor checks the new selection without leaving the draft.

- **Writing and editing:** a text model that supports the request's JSON Schema,
  function tools and, for visual template work, image inputs.
- **Generated images:** the image model used for presentation artwork.
- **Icon and document search:** embeddings for the App's icon index and saved
  presentation notes.

The existing Standard and Smart workflows, editing tools and native presentation
formats remain App-owned. Completed outlines are restored when reopening a draft;
explicit regeneration creates and navigates to a new draft ID. Unvalidated partial
AI output is not a completed outline.

## Optional business services

Stock images from Pexels or Pixabay, external web search and Presenton Community are optional. Presenton manages these services separately. Nimi manages model authorization and credentials.

## Ownership and data

The Electron host owns the SDK/Kit service objects. Python requests only
three fixed model operations over its private UTF-8 process channel. Tools,
retries for presentation schema validation, templates and project state stay in
Presenton. No Nimi credential or generic protected forwarding endpoint is exposed
to the worker. Session invalidation cancels outstanding AI work, stops the worker
and its child processes, and destroys the old renderer before a new scope opens.

Each PC workspace owns its presentations, uploads, exports and search indexes. Notes remain accessible independently of the vector index. Indexes are separated by the embedding space returned by Runtime.

## Support

If a connection was replaced, select it again using the Nimi button. For other issues, report the app version and the failed step in the [issue tracker](https://github.com/nimiplatform/presenton/issues). Omit private presentation content and credentials.
