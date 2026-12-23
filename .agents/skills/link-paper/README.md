# Link Paper

Find direct citations in local PDF bibliographies and optionally add reciprocal Zotero Related Items links. Zotero stores an undirected relationship. The local report records who cited whom.

## Setup

Copy this entire directory into your agent's skills directory, or run the CLI directly from here. Use Python 3.10 or later and install Poppler (`brew install poppler` on macOS or `sudo apt install poppler-utils` on Ubuntu). Verify that `pdftotext -v` works. Open Zotero Desktop, enable its local API, and use a synced personal library with a numeric user ID. Group libraries and unsynced accounts are unsupported. No plugins, other skills, Python packages or cloud API keys are required.

## Preview

Replace the example with a Zotero parent item key. An item key appears in a Zotero link such as `zotero://select/library/items/ABCDEFGH`. Use the parent paper, not the PDF attachment. Each command scans all available personal-library PDFs to discover incoming citations, then selects pairs with at least one endpoint in scope.

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH
python3 -B scripts/link_paper.py --collection JKLMNPQR
python3 -B scripts/link_paper.py --all
```

A collection key selects its direct members, excluding subcollections. Only the primary PDF attachment is inspected. Image-only pages, missing text layers, unusual layouts and inaccessible attachments can cause omissions.

Inspect JSON `matches` for unique DOI or title, author and year matches. These are heuristic and can be wrong. Conflicts and incomplete matches go to `review`. See `skipped` for missing PDFs and extraction failures. The command writes a private cache under `~/.link-paper/<user-id>/`. Reports and evidence may contain unpublished titles, references and local paths. Do not publish them.

## Optional writes

Use [Zotero 10 or later](https://www.zotero.org/support/dev/web_api/v3/local_api) for local writes. Keep Zotero visible. Review the preview before applying. Zotero prompts you to allow Link Paper to edit the library. A one-time permission covers a single item update, so you may see a second prompt for the reverse link. The tool keeps authorization in memory only.

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH --apply
```

This rescans and writes **all eligible matches in scope**. It never deletes existing links. Writes are separate per item, so an interruption can leave one side updated. Inspect the returned statuses and preview again before retrying. Existing links are skipped. The evidence directory preserves the source reference before each attempted write. Changes can sync through Zotero's normal synchronization.

Run offline tests with `python3 -B -m unittest discover -s tests`.
