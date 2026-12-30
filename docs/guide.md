# Zotero Research Workspace user guide

[简体中文](guide.zh-CN.md) · [Project home](../README.md)

## Review and import papers

Select a writable library or collection. Open **Tools → Zotero Research Workspace → Review and Import Papers**. Paste text containing DOIs, arXiv identifiers or URLs and click **查询并预览**. To look up existing records, select them before opening the dialog and click **加入所选文献的 DOI**. Each batch accepts up to 100 entries. Zotero search translators look up identifiers online. Other HTTP and HTTPS links become webpage records with editable titles. The plugin does not fetch those pages.

For journal articles and conference papers, enter one title per line and enable the Crossref checkbox. This sends every nonempty line without an identifier or URL to Crossref and displays up to three matches per line. Remove unrelated text before searching.

Check the destination, titles, authors and years. Select entries and click **确认保存**. Only new identifier matches without a title collision are preselected. New records go to the original library or collection without attachments. Matching DOIs, arXiv identifiers and URLs flag duplicates. For a single exact DOI match, expand **查看拟补全字段** and select the entry to fill blank fields. Existing values and collection memberships stay intact. Repeat the preview if duplicates appear or the fields change before saving.

## Check your first link

After installation, select a paper in Zotero and add another paper in its **Related** pane. Select both papers, right-click and open the graph. A solid line should connect them. The graph controls use Chinese labels. The Zotero item pane groups related papers just like the graph’s **文献** panel. Only groups with papers appear in the item pane. The list fits its contents as you switch papers or resize the pane. Scroll within a long list to see the remaining papers. **完整图谱** opens the graph even when there are no related papers. Click a related paper in the item pane to select it in the library.

Solid lines come from Zotero Related Items. An arrow points from the earlier paper to the later one. Ties and missing publication years leave the line undirected.

## Explore

Select a library or collection and click **文献图谱** beside the search box. Opening the same collection again returns to its existing graph tab. You can also right-click a collection, saved search or selection of papers. In the item sidebar, click **完整图谱** to select the current paper and highlight its direct neighbors and links in the active collection, saved search or library. This reuses an open graph tab for the same scope.

When opening a network or switching collections, Zotero reads the current records. The plugin keeps the last force simulation in memory for reuse when the starting positions, node types, links, canvas size and force settings match. It measures labels again before displaying the graph.

Hover over a paper node to open its preview. The card stays open as you move the pointer diagonally toward its buttons. The top row shows the abbreviated venue, year and paper number on the left, with PDF, Locate and Close on the right. If the title has no number, the card shows the collection name in its place. As space runs out, the card shortens the collection name first. Hover over it to see the full name. Scroll through long previews with a mouse wheel or trackpad. The scrollbar stays hidden.

The network, timeline, previews, paper details and filters use the same venue abbreviations. Narrow cards shorten long venue names with an ellipsis. Hover over an abbreviation in the preview or sidebar to see the full name. Search accepts either form. The plugin uses the venue name and Zotero’s Journal Abbr field. For unrecognized multiword English names, it uses the initials of the main words, which may differ from the official abbreviation. The original Zotero fields stay unchanged.

A CCF A or CCF B badge next to the venue identifies its tier in the 2026 China Computer Federation directory. On narrow previews the badge moves to the author line. Matching runs offline and ignores automatically generated initials. Venues outside the two tiers and uncertain matches have no badge.

The **期刊与会议** filter combines editions of a conference and counts each paper once. An abbreviation matches a full name only when it identifies a single venue of that type in the current graph. Search the list by any of its abbreviations, the full journal or conference name, or the proceedings title. Publications that share an abbreviation remain separate options.

Hover previews and the paper panel show all item tags. **原文摘要** (Original abstract) uses the Zotero abstract when available. Otherwise, the plugin extracts the abstract from the local PDF text index or reads the first page of an unindexed PDF. It omits this section if it cannot identify the abstract boundaries. Note paragraphs starting with “摘要:” or “Abstract:” appear separately under **笔记摘要** (Note summary). You can collapse each section independently. The plugin uses nearby text in the PDF to identify words split across lines. Ambiguous breaks may remain. Extraction leaves library records unchanged.

**Edit a note summary.** In a hover preview or the paper panel, double-click the text under **笔记摘要**, or focus it with Tab and press Enter. Click **保存** or press ⌘+Enter on macOS or Ctrl+Enter on Windows and Linux. Only the summary text in the original child note changes. Pasted lines become a single paragraph. Press Esc to cancel.

Read-only notes and summaries with mixed formatting that cannot be safely replaced remain view-only. If the source changes during editing, the editor keeps the draft and stops the save. Copy the draft before cancelling, then refresh the graph to review the latest text.

Use the top toolbar to choose a collection or click **刷新** (Refresh) beside its name to reload links from Zotero. The far-left button toggles the left sidebar. Switching between **关系图** (network) and **时间线** (timeline) keeps the selected paper. The graph remembers your last layout.

Press `/` or click the search box in the top toolbar to search by title, abstract, author or venue. Search remains available while reading paper details or with the sidebar closed. Separate terms with spaces to match all of them across these fields. Year counts reflect the search.

Use the ↑ and ↓ keys in the search box to cycle through matches, or click the arrow buttons. The counter shows the current paper’s position and the total number of matches. The graph pans to an offscreen match without changing the zoom level. Press Esc to clear the search text and keep the other filters.

If the graph includes several collections, the legend at the bottom left of the canvas shows their colors and paper counts. Click a collection to exclude or restore its papers.

Use the bottom-right zoom controls and **适应窗口** to fit the graph to the window. Node labels show the short title and first author. If the short title is missing, the first line keeps any leading paper number. Below 70% zoom, secondary details and shared author names disappear. Below 60%, other labels disappear too. Hover, select or search to reveal the relevant labels.

- **Select a paper.** Click a node to highlight its direct neighbors and open **文献** in the left sidebar. A colored bar beside each related paper marks its group. Earlier papers appear under **参考文献** (orange), later papers under **引用本文** (blue-violet), and papers with the same or missing years under **其他** (gray). Hiding arrows leaves these groups unchanged. Switching to **筛选** keeps the selection. Click empty space on the canvas to clear the selection. Esc also clears it when the search box is empty.
- **Read the details.** The title, authors, publication details and tags stay above the scrolling abstracts and related papers. In a short window, you can scroll the paper information separately if it exceeds the available space.
- **Return to the source.** At the top of the panel, click **PDF** to open the local PDF in Zotero or return to its existing reader tab. **定位** selects the item in your library. Click the short label to select it for copying. Abbreviations come from Zotero's Short Title field. A leading paper number in the title appears in the label, for example `Lee等(sp'2024,06-023)`.
- **Follow an author.** Dashed lines connect papers to a shared author. Enable author nodes under **筛选 → 共同作者**. Select a name or use the author menu to filter. Hiding author nodes keeps this filter active. Clear it with ×. Names must match across at least two papers, so identical names can merge people and spelling variants can split them.
- **Watch the sequence.** On the **筛选** tab, click **播放** to reveal papers by publication year, with undated items last. Links appear once both papers are visible. Authors appear with their second paper. Click again or press Esc to stop.
- **Adjust the view.** In the graph sidebar, open **设置 → 外观** to change arrows, text transparency, node size and line width. At full transparency, hover, select or search to reveal labels. Under **布局微调**, spread out a crowded network by increasing repulsion or link length, or reducing attraction or centering. These controls only affect the network. Changes are saved locally. **恢复默认** resets these controls.

## Discover papers

Open **文献发现** in the full graph sidebar. Rankings, feeds and keyword searches work even in an empty library. Check the data disclosure below the query and click **查询**. Cancel an active request or retry later after rate limiting. Closing the dialog or refreshing the graph clears the results.

- **Hugging Face 榜单** lists trending, daily, weekly and monthly papers. Pick a date to browse its day, week or month. Sort by votes or publication date and use **仅 GitHub** to find papers with a code repository.
- **arXiv 每日推荐** sends only a subject code such as `cs.LG` to arXiv. English terms from titles, tags and abstracts in the current graph rank new and cross-listed submissions locally. Results show the matching terms.
- **OpenAlex 检索** sends the entered keywords. Select a graph node to find citing papers, references or similar works by DOI. Shift-click two nodes for **共同参考文献**.
- **图谱新增引用** checks the current graph. Switch to a library, collection or saved search, then select the last 7, 30, 90 or 365 days. The plugin sends batches of DOIs, including those derived from arXiv links, and public work IDs to OpenAlex. Results identify recently published papers and the local titles they cite, with counts of matched and skipped records. The date filter uses publication dates, so repeat queries can return the same papers. Zotero relationships stay unchanged.
- **CCF 截稿** reads the community CCFDDL calendar published on GitHub. Filter upcoming rounds by field, grade or name. Star individual rounds locally. Abstract and paper deadlines use local time. Click a conference title to check its website.

Click **筛选** to display the extra filters. Select a paper to reveal the comparison and import buttons. Filters, sorting and result searches apply to loaded records. **显示更多** reveals more of the current batch and **加载下一页** requests the next page. **隐藏图谱匹配** hides identifier and normalized title matches. Check title matches for ambiguity. The title, **阅读 PDF**, **原文页面** and **GitHub** open external links where available. Records without DOIs can use the source metadata.

### Screen abstracts before reading full texts

1. Select two to eight papers and click **比较摘要** to compare abstracts. For model assistance, edit the question and click **发送摘要给 Codex**. Only the question and the titles and abstracts of candidates with abstracts are sent. The report shows matched quotes per paper and flags missing or unverifiable evidence. No records have been saved yet.
2. Deselect unwanted papers and click **导入所选**. Direct import without screening supports up to 100 records. Check the destination, metadata and duplicate matches before **确认保存**. The destination follows the Zotero selection when the import window opens and may differ from the graph scope.
3. After saving, click **查找可用全文** to let Zotero search online and download eligible attachments. Availability depends on the source, access rights and library permissions. Alternatively, attach PDFs manually and retry. **继续精读** starts a conversation anchored to the first available local PDF. Review the one-time reading task and question before sending. If the current chat or a side chat is busy, the import window stays open. Retry after the answer finishes. The new draft occupies a separate session.

## Highlight excerpts

Select **高亮摘录** at the top of the graph to browse PDF annotations across the current collection or library. Combine a keyword with color, type and tag filters. Select an excerpt to jump to its location in the Zotero reader, where comments and tags can be edited.

Expand **高亮摘录** in a paper’s details to see its annotations. This section stays hidden for papers without excerpts. Custom color labels change the graph’s legend and leave the original annotation colors intact.

## Figures, equations and references

In a Zotero PDF tab, click **图表** on the toolbar. The panel reads text locally, one page at a time. Filter by figure, table, algorithm, equation, reference or paragraph and search by keyword. Click an entry to locate and briefly highlight the source. Move the panel to the opposite side if it covers the text.

Use **更多** for bookmarks, region capture and panel placement. The **⋯** button on each result opens its actions. Press Esc to dismiss these actions before closing the panel.

Select a citation such as `[12]`, `[4–7,9]`, `[4], [5]` or `[4]–[6]` and click **预览参考文献**. Jump to each entry or use **打开来源** to inspect its DOI or arXiv record. **预览导入** opens the record for review. For entries without identifiers, use **按题名查找**, keep only the title in the import window and enable title search. Matching requires a separate references heading and entries numbered with square brackets or a period. After visiting a figure or reference, click **返回跳转前位置** to resume reading.

Select a cross-reference such as `Fig. 2`, `表 3` or `(4)` to preview a figure, table or equation. **库内摘要** checks the reference DOI or arXiv ID against the current library. Only a unique match enables library navigation.

Choose **添加书签** to store the reading position. Find, rename or remove it under **书签**. **高亮建议** uses local Chinese and English phrase patterns to identify possible contributions, results and limitations. Review each passage and click **添加高亮** to create a Zotero annotation.

Check text across categories and click **加入问答** to review the selected passages and page numbers in a new conversation before sending. Captions include text only. To include the actual figure or equation layout, click **框选截图** and drag on the current page. Add up to four images totaling 8 MiB. Click a thumbnail to remove it or press Esc to cancel a capture.

Navigation uses extractable Chinese and English captions, equation numbers and text coordinates. For pages without a text layer, matching local MinerU advanced cache entries support page-level navigation. Capture scans directly or reopen a searchable PDF after OCR. Unnumbered equations, complex columns and scattered glyphs can cause missed or incorrect matches. Closing the panel stops analysis and discards selections that have not been added to chat.

## Zotero notes

In the PDF reader’s notes pane, open a child note of the current paper or a standalone note in the same library. If another paper’s child note is still visible, switch notes first. Use Zotero’s **Add to Note** and annotation tools for the original passage. Choose **翻译选区** and click **加入笔记** when the translation appears. The note receives the original text, translation and a link back to the PDF page. Delimited LaTeX becomes native math. In **图表**, choose **摘记** to collect selected text and captures. Screenshots require an open editable note and permission to add attachments.

Chat temporarily hides the note for the same PDF. Click the note button below a main or side answer to insert the answer or a selected passage with headings, lists, formulas and sources. Close chat to see the note. Without an active note, single-paper content goes into a new child note. A child note created from the reader’s notes list opens for subsequent additions. For a standalone PDF, open a note in the same library or create a parent item first.

Save pending drafts in the old editor before upgrading. Saved notes, embedded images and source links remain in their original library without conversion. Find and edit them in Zotero. Handwritten `[[title]]` references and question markers remain plain text.

## Ask about a PDF

Sign in to the Codex CLI with ChatGPT using `codex login`. Select a paper in the graph or open its PDF, then click **ChatGPT** in the right sidebar. Above the input, click **+** to add papers, **框选截图** to capture a figure or the model name to choose a model and reasoning effort. You can also paste images into the input. Reopen the same PDF to resume a saved conversation.

Choose a starter question to draft a prompt. Switching starters replaces the previous unedited template and keeps your own text and edits. Press Enter to send or Shift + Enter for a new line.

Scroll up to keep reading while an answer streams. Click the down arrow above the input to return to the latest message. Hover over a page citation or focus it with Tab to preview the source and any available quotation. Press Esc to dismiss the preview. Click the citation or press Enter to open the original passage.

If no paper is selected or a local PDF is missing, a notice appears near the bottom of the window and disappears automatically. You can keep typing or select a paper immediately.

Chat renders multiline LaTeX between `\[` and `\]` or paired `$$` delimiters. Put the opening delimiter on its own line. Reopening a conversation renders saved answers again.

Click **+** to search for papers, add related papers or choose a collection. Type `@` to mention a paper directly. Shift-click graph nodes to compare them. Expand sources to inspect evidence, click citations to open the corresponding PDF and use the note button to save answers or selections.

In the library, select multiple papers from one library and click **ChatGPT** in the right rail. If none of the selected papers has a local PDF, comparison starts in abstract mode when at least one record has an abstract. Click an added paper’s label to open its PDF or locate a record without a local PDF. Click × or focus the label and press Delete or Backspace to remove it.

Choose `/摘要初筛` to send only the current main question, titles and library abstracts, excluding history, images, selections and annotations. Added records without PDFs can take part. Choose `/论文精读` for full text and edit the draft before sending. Expand **来源** to check page coverage, partial excerpts, missing attachments and quote warnings for each paper. Abstracts have no PDF page references. The note button below a multi-paper answer creates a standalone note in the same library with the comparison, source coverage, matched quotations and missing-source warnings.

Type `/` at the start of a line or after a space and filter by name. Use ↑ and ↓ then Enter, or click a command. Esc closes the list. The command replaces only the slash and query. Review the draft before sending. Use **＋ 自定义指令** to save a prompt and **编辑** to change or delete it.

Ordinary questions retrieve relevant passages automatically, even in older conversations. Choose `/梳理批注` to include annotations or `/MinerU` to use existing local results without starting a parser. The task above the input applies to one question. Click × to cancel it. A retry uses the original question’s context.

Click **引用** below a screenshot or pasted image in a previous question to add just that image to the current draft. The text and other attachments stay in place. Click a thumbnail to preview it or **×** to remove it from the draft. New questions send only the images shown in the composer, even in older conversations. Retrying an answer uses the original question’s images. `/摘要初筛` sends no images.

Hover over an earlier message or press Tab to reach its actions. Edit or reuse a question, or open **更多操作** below an answer to regenerate it or start a branch. Sending an edit or regenerating an answer preserves the original conversation. Use the arrow keys to move through the menu, Enter to select and Esc to return to the button.

Open **会话历史** at the top to search, pin or rename conversations. Use **更多会话操作** at the bottom of the history panel to export or delete the active conversation. Detach the window to keep it on top. Reopen the same PDF to restore drafts and history. Long conversations use model calls to summarize older turns.

Select text or click a formula in an answer, then choose **侧边聊天** to ask follow-up questions, even while the main answer is streaming. The side chat button below an answer opens a discussion of the whole answer or resumes its most recent thread. Its count shows how many threads belong to that answer. Use **+** to start another thread on the same passage. The history button lists threads in the current conversation and lets you switch or delete them.

Drag the divider or focus it and use the left and right arrow keys to resize the panes. Double-click to restore the default split. Narrow windows show one pane at a time. Press Esc or click the close button to return to the main conversation. A pending reply continues after the side pane closes. Threads and drafts are stored locally with the parent conversation and deleted with it. Side questions use the main model settings and share the selection, original question and answer, relevant paper material and side thread context with the model. Side messages stay out of the main conversation.

If the original question includes images, expand **引用主问题图片** above the side input. Click a thumbnail to preview it. Use **引用** or **移除** for each image. Only selected images accompany this request. Each retry or new question requires a fresh selection.

Detach a conversation to keep it open while discussing a different paper in the sidebar. Opening the same attachment focuses its existing window. Close or detach the other conversation before docking a window.

Search history by message, side discussion or source title. Choose **导出 HTML** to save the active conversation and its side discussions to an offline HTML file. This includes submitted selections, images and quotations. Drafts are excluded. The file may contain private material.

Use the note button below a main or side answer to save the answer or a selected passage. Notes retain verified quotations and page links. **资料摘录** requires a match in both the supplied passage and the PDF text on that page. Annotations can guide retrieval but cannot establish a match. A text match does not establish support for a claim. Unmatched quotations and older unverified quotes are labeled **引文待核对**.

Sending a question shares the current images, relevant paper content and recent conversation text with the cloud model. See [Ask Codex in Zotero](../README.md#ask-codex-in-zotero) for retrieval and storage details.

## Bilingual reading

Run `codex login` and sign in with ChatGPT. Click the **双语阅读** icon in the PDF toolbar to send extractable text from the entire paper and the glossary to the model in batches via Codex CLI. Translation uses the account’s allowance. The current page takes priority and the remaining pages follow automatically. Progress disappears when all pages are ready. Select a target language above the translation (Simplified Chinese by default) or open settings to edit the glossary.

Select text and click **翻译选区**. The plugin checks the local glossary (one `term = definition` per line), built-in Simplified Chinese research terms and exact matches in the current bilingual pane. A miss or an explicit click on **用 Codex 翻译** sends the selection (up to 12,000 characters) and glossary to Codex. On macOS, use **系统词典** directly for short terms. Language changes in the popup affect only this selection. Press Esc to close.

When text coordinates are available, **固定译文** stores the original, translation and location. Reopen the PDF to see the marked passage. Search either language under **图表 → 固定译文** to locate or remove pins. Bookmarks and pins are stored as plain text under `citation-graph-marks` in the local profile and leave the PDF unchanged. Hover or focus a translated paragraph with coordinates to highlight its source, or click it to navigate.

Shift-click **双语阅读** to translate only the current page. Scrolling does not submit other pages. Click the page button to translate another page, or **翻译全文** for the rest.

Drag the divider or focus it and use the arrow keys to resize the panes. Double-click to reset the ratio. The reader remembers the width and fits the original PDF to the left pane, where annotations remain available. Scroll either pane to synchronize the reading position. Multiple columns can share a vertical position. Click a translation to locate the source. Paragraphs with source coordinates show the corresponding highlight colors.

Click the toolbar icon again to close the pane and pause translation. Completed pages are cached locally by language and reused when the source text and glossary still match. Retry failed pages individually or together. The reader can reuse existing local MinerU output. Scanned pages without a text layer or usable cached text require OCR.

Blank translations are retried once. Unchanged paragraphs on the same page can be reused after a source edit if the language and glossary still match. After translation, open **翻译设置** and click **导出双语 PDF** or **导出译文 PDF**. The export reflows searchable text by original page and paragraph for requested pages only. It omits original figures and layout. Confirm any pages without translations to include a placeholder for each.

## Reading status

In Zotero, open **Settings → 文献工作台 → 阅读状态**. The initial rules draw a green ring for the tag `已读` and an orange ring for `正在阅读`. All other papers default to `未读` with no marker. Add, remove or reorder states, edit their names, icons and colors, and choose a ring, fill or no marker. Click **保存阅读设置** to save, then **刷新** in the graph. The rules stay on this computer and leave Zotero items unchanged.

Click **新增状态** to add a state. The preview updates as you edit the name, icon and node marker. You can use an emoji as the icon. The first condition already checks for an exact tag match. Enter the tag name, or change **依据** to **条目字段** (item field) to match a field instead. For example, select Title from the menu, choose **包含** (contains) and enter a keyword. The advanced option accepts a custom Zotero field name.

To mark papers tagged `review` in the collection `This week`, name the new state **Review**. Select **全部条件** (all conditions), enter `review` in the tag condition and click **添加条件** to add a collection name equal to `This week`. Move this state above **已读** if it should take precedence.

Rules run from top to bottom. By default the first matching state wins. Enable multiple matches for segmented rings. A state can be restricted to appearing in filters only when it matches alone. Each state can require all or any of its conditions. A state without conditions can serve as the fallback. Text comparisons are case-sensitive. Collection names refer to direct membership. A saved position on any file attachment counts as reading progress, even on the first page.

Under **导入或导出配置**, export and copy the JSON to share rules. Paste a configuration and click **预览导入** to review it. Imports and resets take effect after saving.

To mark a paper as in progress when it has either a saved position or a manual tag, choose **任一条件** (any condition). Set **附件阅读进度** to **存在** and add a **标签** condition equal to `reading`. Place this state below **已读** so a completed paper with a saved position keeps its completed status.

## Optional skills

Open `toolkit/` in a client that discovers project skills or copy a complete skill folder from `toolkit/.agents/skills/` into the client’s skills directory. [Link Paper](../toolkit/.agents/skills/link-paper/README.md) checks PDF bibliographies, [MinerU](../toolkit/.agents/skills/mineru/README.md) reads documents, and [Zotero MCP](../toolkit/.agents/skills/zotero-mcp/README.md) uses a connected server to query the library.

Use `--items ABCDEFGH JKLMNPQR` with Link Paper to select several parent items. The `--metadata titles.json` option maps parent keys to standard titles for matching. The evidence keeps the original Zotero titles. Use `--output-dir` to choose the evidence and cache directory.

## Troubleshooting

- **Only dots appear.** Check the Related pane in Zotero and include both papers in the current scope. Clear the author filter, restore hidden groups and click **刷新**. Shared authors and tags do not create solid links.
- **The graph is off screen.** Click **适应窗口** to fit the graph. If only labels are missing, check text transparency under **外观**.
- **A status looks wrong.** Check higher-priority rules, capitalization and direct collection membership. If the name is right but no color appears, check whether **节点显示** is set to **不标记** (no marker). Save and refresh the graph.
- **A PDF will not open.** Click **定位** and check that Zotero can open a local PDF attachment for that item. The browser demo cannot open attachments or select items in Zotero.
