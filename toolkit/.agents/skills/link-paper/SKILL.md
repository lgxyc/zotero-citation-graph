---
name: link-paper
description: Find which papers cite or are cited by a paper, collection, or personal library in Zotero. Create or complete Related Items links for direct citations on request.
---

# Link Paper

Use each paper’s bibliography to trace direct citations between papers in the user’s Zotero library.

## Find citations

Run the preview from this directory with the paper’s parent item key.

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH
```

For a collection’s direct members, replace `--item ABCDEFGH` with `--collection JKLMNPQR`. Use `--all` for a whole-library request.

Each entry in `matches` represents `citing` → `cited`. Identify the cited paper from `reference` by DOI or by full title, first author and year.

- “What does A cite?” Find A in `citing` and list the `cited` papers.
- “Who cites A?” Find A in `cited` and list the `citing` papers.

Use paper titles in the answer. When reporting both directions, group them separately.

## Link papers in Zotero

Zotero stores Related Items links in both directions. Show which pairs need a new link (`pending`), which need the reverse link (`one-sided`) and which are already linked (`existing`).

Appending `--apply` rescans and writes every eligible pair in scope. Run it only when the user explicitly approves the full scope shown in the preview. Report newly linked, repaired and existing pairs separately.
