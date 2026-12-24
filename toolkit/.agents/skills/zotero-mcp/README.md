# Zotero MCP

[操作指南](SKILL.md)按检索、阅读、题录管理和笔记编辑列出工具及其参数。

## 读取指定页

用 `zotero_lookup_paper` 的 `query` 查找文献。将返回的父条目键传给 `zotero_read_pdf_pages`。页码从 1 开始，包含起止页。

```json
{"item_key": "ABCDEFGH", "start_page": 3, "end_page": 5, "format": "text"}
```

## 创建和追加笔记

用 `zotero_manage_note` 在父条目下创建笔记。

```json
{"action": "create", "item_key": "ABCDEFGH", "note_text": "第 3 页给出了样本的选择标准。"}
```

从 `zotero_get_notes` 获取笔记键，再次调用 `zotero_manage_note` 追加正文。

```json
{"action": "update", "item_key": "JKLMNPQR", "note_text": "第 5 页列出了分组结果。", "append": true}
```
