---
name: link-paper
description: Find direct citations between papers in a local Zotero personal library. Preview incoming and outgoing references for an item, collection or library. Add reciprocal Related Items links only when explicitly requested.
---

# Link Paper

Run commands from the directory containing this file. Check [setup](README.md) first. Use Python 3.10+, Poppler's pdftotext and Zotero Desktop with the local API enabled. No other skill or plugin is required.

## Choose the scope

Use the parent item's Zotero key, the collection key for direct members, or the whole personal library only when requested. If the scope is unclear, ask. Never expand a failed lookup to the whole library.

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH
python3 -B scripts/link_paper.py --collection JKLMNPQR
python3 -B scripts/link_paper.py --all
```

These commands preview changes. Finding incoming citations requires inspecting other papers in the personal library. Only pairs with at least one endpoint in scope qualify.

## Review and apply

Check the JSON report. The paper identified by `citing` cites `cited`. Verify the bibliography text against the proposed target, using DOI or full title, first author and year. Exclude ambiguous references, version conflicts and indirect connections. Do not infer a citation from shared authors or keywords. Report skipped files and extraction errors separately.

Show the user the proposed changes. Only append `--apply` to the same command when the user authorizes all eligible pairs in that scope. Zotero 10+ asks for local write permission. Never ask for credentials. If authorization is denied or an item changed, stop and run a fresh preview before trying again.

Report pending, one-sided, existing, newly linked and repaired pairs separately. If a write is unverified, inspect both items before retrying. The local evidence record preserves citation direction but does not establish that both writes succeeded. Zotero Related Items links are undirected.
