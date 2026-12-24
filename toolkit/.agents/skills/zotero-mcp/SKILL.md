---
name: zotero-mcp
description: 使用 Zotero MCP 检索文献、读取 PDF 与批注、管理题录、附件、分类、标签和笔记。
---

# 使用 Zotero MCP

## 定位条目

用 `zotero_list_libraries` 获取文库 ID，`zotero_switch_library` 切换目标文库。用文库与条目键共同定位记录。

- 按 DOI、完整题名、`key:ABCDEFGH` 或 `citekey:Reed2024` 调用 `zotero_lookup_paper(query)`。结果中 `candidates` 给出父条目键、题名、DOI 和匹配依据。
- 用 `zotero_search_items` 按题名片段、作者或标签检索，用 `collection_key` 限定分类。多条件组合使用 `zotero_advanced_search`。
- 用父条目键调用 `zotero_get_item_metadata` 读取题录，调用 `zotero_get_item_children` 取得附件键和笔记键。

## 阅读原文和批注

用 `zotero_get_item_fulltext` 读全文，或按 `zotero_get_pdf_outline` 的目录选择章节，用 `zotero_read_pdf_pages` 的 `start_page` 和 `end_page` 指定页码范围。查看图表和公式时用 `format="image"`。用 `zotero_get_attachment_path` 获取本地附件路径，`zotero_get_annotations` 读取高亮和批注。

## 维护题录

- 创建条目时，将 DOI、网址、BibTeX 或文件路径传给 `zotero_add_item` 的 `source`。用 `if_exists="skip"` 复用已有记录。给已有条目添加 PDF 时，将父条目键和 `file_path` 传给 `zotero_attach_file`。
- 修改题录时，用 `zotero_update_item` 的 `fields` 指定字段，`creators` 指定有序作者列表，`add_tags` 和 `remove_tags` 增减标签。
- 用 `zotero_get_collections` 取得分类键。向 `zotero_set_item_collections` 传入 `item_keys`，通过 `add_to` 和 `remove_from` 调整分类归属。

## 编辑笔记

用 `zotero_get_notes` 的 `item_key` 列出父条目的笔记，或用 `query` 全库检索笔记与批注。编辑富文本时，传入 `truncate=false` 和 `raw_html=true` 获取完整 HTML。

`zotero_manage_note` 的 `action="create"` 使用父条目键，`action="update"` 使用笔记自身的键。`note_text` 接收 Markdown 或 HTML，更新时传入完整正文，追加内容时指定 `append=true`。
