# Local graph architecture

`bootstrap.js` registers `resource://citationgraph/` and loads the host scripts. [The host](../src/plugin.js) owns Zotero access, menus, tabs and the item pane. The graph receives serializable data through `postMessage`. Zotero objects stay in the host.

## Relationships

The host loads metadata and relations for a library, collection, saved search or selection. [The resolver](../src/resolver.js) looks up each related item by library and item key. It skips self-links and out-of-scope items and deduplicates unordered pairs of item IDs. A link recorded at either end therefore produces the same edge. The item pane includes incoming links from the rest of the library.

An edge has string endpoints `source` and `target`. When both publication years are known and differ, the earlier paper comes first and `directed` is true. Otherwise item IDs determine a stable order and the edge has no arrow. Chronology alone cannot establish that one paper cites the other.

[The page](../content/graph.js) uses the same visible edges for the force layout and timeline. [Author grouping](../content/relations.js) uses normalized names and counts distinct papers. Hiding author nodes preserves the author filter. Author links exist only in the view.

## Reading status

[The preferences editor](../content/preferences.js) and the host share [the rule definitions and validator](../content/reading.js). A rule combines its conditions with all or any. The first match supplies the primary style. Multiple-match mode also carries each matched style for rings and filters. States without conditions are skipped during matching. The fallback identifies a state by ID so renaming or reordering it preserves the selection.

## View lifecycle

`graph.html#full` runs in a tab and `graph.html#ego` runs in the item pane. The host changes the active scope only after loading succeeds. It clears stale graph tabs at startup and removes graph tabs on shutdown because Zotero cannot restore this tab type.
