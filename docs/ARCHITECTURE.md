# Local graph architecture

[The host](../src/plugin.js) owns Zotero objects. The graph runs in a content browser, so only serializable data crosses the message bridge. Keep the same boundary in the [sample host](../dev/sample-host.js) so both layouts and the item pane can run independently of Zotero.

## Relationships

Zotero Related Items links have no citation direction. The [resolver](../src/resolver.js) uses publication order as a visual convention. A chronological arrow does not establish that one paper cites another. Keep [author links](../content/relations.js) in the view so that displaying a collaboration never changes the library's paper relationships.

## Reading status

The preferences editor and the host share [reading rules](../content/reading.js). A fallback refers to a state by ID so that renaming or reordering states preserves the selection. Personal markers and matching preferences belong in user settings.

## View lifecycle

Switch the active scope only after loading succeeds so a failed selection can be retried without losing the current graph. Zotero cannot restore custom graph tabs, so the host removes them on shutdown and clears stale tabs at startup.

## Paper chat

A slash command inserts text into the draft. The saved list is authoritative, including an empty list. Older preferences contain only user commands, so the editor merges those with the defaults before the first save. A revision check prevents a second window from overwriting a newer list.

Each turn binds the paper tool to the selected Zotero records. Codex addresses them by ordinal and receives no file paths. A search locates pages. Only material actually read can support a verified quotation. Keep the evidence for verification in memory and store page references and excerpts with the answer.
