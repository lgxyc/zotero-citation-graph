# Link Paper

Link Paper 从 Zotero 个人文库的 PDF 参考文献中识别直接引用。每对结果至少有一篇论文属于指定范围。

## 查询和关联

在本目录运行以下命令。第一条查询单篇论文的引用与被引，第二条为一组论文建立关联。

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH
python3 -B scripts/link_paper.py --items ABCDEFGH JKLMNPQR --apply
```

用 `--collection STUVWXYZ` 查询一个分类的直属文献，或用 `--all` 查询整个个人文库。

## 使用标准题名

`--metadata titles.json` 接收由父条目键和标准题名组成的 JSON 对象。匹配时使用标准题名，结果和证据保留 Zotero 中的原始题名。

```json
{
  "ABCDEFGH": "Seasonal Patterns in Imaginary Orchards",
  "JKLMNPQR": "Collecting Rainwater on an Imaginary Island"
}
```

## 读取引用证据

输出中的 `matches` 记录引用方 `citing`、被引方 `cited`、参考文献原文 `reference` 和匹配依据 `method`。Zotero 保存双向关联。执行 `--apply` 时，脚本按引用方向将证据写入 `evidence/<citing>-<cited>.json`。

`--output-dir` 指定包含 `evidence/` 和 `cache/` 的目录，默认使用 `~/.link-paper/<用户 ID>/`。
