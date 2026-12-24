---
name: link-paper
description: 从 PDF 参考文献中识别 Zotero 个人文库内论文的直接引用与被引，按需建立双向关联并保存引用证据。
---

# 识别论文的直接引用

在技能目录中运行 [link_paper.py](scripts/link_paper.py)，以父条目键指定目标论文。

```sh
python3 -B scripts/link_paper.py --item ABCDEFGH
```

用 `--items ABCDEFGH JKLMNPQR` 指定多篇论文，`--collection STUVWXYZ` 选择分类的直属文献，`--all` 选择整个个人文库。用 `--metadata titles.json` 提供父条目键到标准题名的映射，用 `--output-dir` 指定证据和缓存的存放目录。

脚本扫描文库中各篇论文的参考文献，优先按 DOI 匹配，或联合比对完整题名、第一作者姓氏和发表年份。每条 `matches` 记录中，`citing` 引用 `cited`，`reference` 给出参考文献原文。按目标论文在引用关系中的位置，分别列出它引用的论文和引用它的论文。

建立关联时追加 `--apply`，将所选范围内的匹配写入 Zotero「相关条目」。按论文题名报告新增、补齐和已有的双向关联。
