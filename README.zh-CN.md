<p align="center">
  <img src="assets/citation-graph.svg" width="100%" alt="Zotero Research Workspace">
</p>

<p align="center"><strong>从一篇论文出发，在 Zotero 里追踪相关文献、共同作者和研究脉络。</strong></p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#接入-ai-助手">接入 AI 助手</a> ·
  <a href="docs/guide.zh-CN.md">使用指南</a> ·
  <a href="https://github.com/lgxyc/zotero-research-workspace/releases/latest">下载</a>
</p>

<p align="center">
  <a href="https://github.com/lgxyc/zotero-research-workspace/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lgxyc/zotero-research-workspace?logo=github&amp;color=8250df"></a>
  <a href="manifest.json"><img alt="Zotero 7 to 10" src="https://img.shields.io/badge/Zotero-7–10-cc2936?logo=zotero&amp;logoColor=white"></a>
  <a href="https://github.com/lgxyc/zotero-research-workspace/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/lgxyc/zotero-research-workspace/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/lgxyc/zotero-research-workspace/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/lgxyc/zotero-research-workspace/total?color=087e8b"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-e89a26"></a>
</p>

**文献工作台（Zotero Research Workspace）** 把 Zotero 中的“相关条目”画成一张交互式文献图谱。选中一篇论文，看看哪些作者连接了不同研究方向，再从侧栏打开下一篇 PDF。图谱在本地运行，无需 AI 账号、Python 环境或云服务。

![示例文库中的 12 篇论文、3 位共同作者和阅读状态标记](assets/sample-library.png)

> [!NOTE]
> 实线表示 Zotero 中已有的关联，箭头从发表较早的论文指向较晚的论文。两篇论文同年发表或任一篇缺少发表年份时，连线不显示箭头。

## 快速开始

1. **[下载 Zotero 插件（.xpi）](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/zotero-research-workspace-0.5.0.xpi)**。从源码构建时，安装包为 `build/zotero-research-workspace-<版本号>.xpi`。
2. 在 Zotero 桌面版打开“工具 → 插件”，点击齿轮，选择“从文件安装插件”，打开刚下载的 XPI。如果旧版沿用原作者的插件 ID，请先停用旧版。从本仓库发布页安装的版本可直接升级。
3. 选中一个分类，点击搜索框旁的“文献图谱”。也可以只选几篇论文，右键打开图谱。

**只有节点，没有连线？** 在 Zotero 中选一篇论文，在“相关条目”中添加另一篇，再回到图谱点击“刷新”。两篇论文都要在当前范围内。[查看完整操作指南](docs/guide.zh-CN.md)

## 沿着一篇论文探索文库

Zotero 条目侧栏和图谱的“文献”页均按发表年份将较早的关联论文列入“参考文献”，较晚的列入“引用本文”，同年或缺少年份的列入“其他”。“参考文献”和“引用本文”各组内均按发表年份从新到旧排列。阅读状态标签显示设置中的图标和名称，省略颜色圆点。

在 Zotero 条目侧栏中，将指针悬停在任一组关联文献的条目上即可预览。刊会简称、年份、文献编号和操作按钮排在同一行。悬停在简称上可查看全称。移入卡片后，可以打开 PDF、在 Zotero 中定位条目，或展开和折叠摘要。点击 × 可关闭预览。

**筛选文献。** 柱顶数字表示当年的论文数。点击年份或输入年份范围，勾选要保留的条件，点击减号排除某一项。每组数字反映其他条件生效后的篇数。悬停预览和文献侧栏均将 Zotero 标签与阅读状态分开展示。“原文摘要”和“笔记摘要”可分别展开或折叠。

**从一篇论文出发。** 点击节点，图谱会突出显示与它直接相连的论文。滚动查看摘要和关联文献时，论文信息和“PDF”“定位”按钮固定在侧栏顶部。

**看看谁连接了不同方向。** 打开“共同作者”，点击作者姓名，筛选这位作者在不同分类中参与的论文。虚线表示作者关系。插件按姓名匹配，遇到同名作者时需要核对题录。

**按时间回看研究进展。** 点击画布顶部的“时间线”，点击“播放”。论文按发表年份依次出现，连线会在两端的论文都出现后显示。缺少年份的论文最后出现。

![时间线选中 Nova，侧栏按年份列出五篇关联论文](assets/nova-timeline.png)

两张截图均来自 Zotero 10.0.11，使用同一个虚构文库。选中 2023 年的 Nova 后，能看到两篇更早、两篇更晚的论文，以及一篇同年发表的论文。[在本地体验示例](#开发与预览)

### 让阅读状态符合自己的习惯

假设你每周五参加读书会，想把“读书会”分类里带有 `review` 标签的论文标出来。在“设置 → 文献工作台 → 阅读状态”里新增“周五讨论”，选一个紫色外圈，添加分类和标签两个条件，选择“全部条件”。把这条规则移到“已读”上方，已经读过但还要讨论的论文也会显示紫圈。

如果希望显示多个状态，可启用多状态匹配，用分段色环同时标出。保存后刷新图谱即可。规则只改变图谱上的显示，不会修改文献。[了解规则优先级、默认状态与配置分享](docs/guide.zh-CN.md)

## 接入 AI 助手

图谱展示文库里已有的关联。想找出遗漏的引用、核对论文原文，或让 AI 帮你检索文库，可以按需安装下面的工具。

| 想做什么 | 下载 | 使用方式 |
| --- | --- | --- |
| 让 AI 访问 Zotero 文库 | [Zotero MCP 服务端](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/zotero-mcp-server-0.17.3.zip) | [连接服务端](.agents/mcp/zotero-mcp/README.md)，提供检索、题录、附件和笔记工具。 |
| 让 AI 学会使用这些工具 | [Zotero MCP Skill](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/zotero-mcp-0.5.0.zip) | [操作指南](toolkit/.agents/skills/zotero-mcp/README.md)帮助 AI 确认条目、核对来源，并按授权修改文库。 |
| 从 PDF 中找出直接引用 | [Link Paper Skill](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/link-paper-0.5.0.zip) | 先[预览匹配结果](toolkit/.agents/skills/link-paper/README.md)，确认后再写入 Zotero 双向关联。 |
| 核对扫描页、表格或公式 | [MinerU Skill](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/mineru-0.5.0.zip) | [另行安装 MinerU](toolkit/.agents/skills/mineru/README.md)，解析文档并定位原文页码或内容块。 |

<details>
<summary><strong>连接 Zotero MCP 服务端</strong></summary>

在 Zotero 高级设置中启用本地 API。安装 [uv](https://docs.astral.sh/uv/) 后，从本项目根目录运行以下命令。

```sh
uv tool install ./.agents/mcp/zotero-mcp
zotero-mcp --help
```

将以下配置合并到客户端的 MCP 配置文件中。如果客户端找不到命令，请改用可执行文件的绝对路径。

```json
{
  "mcpServers": {
    "zotero": {
      "command": "zotero-mcp",
      "args": ["serve"],
      "env": { "ZOTERO_LOCAL": "true", "ZOTERO_LOCAL_WRITE": "false" }
    }
  }
}
```

本仓库构建的服务端可用 `ZOTERO_LOCAL_PORT` 指定 Zotero 本地 API 端口，默认值为 `23119`。各端口单独保存本地授权。

这份配置关闭了本地写入。AI 客户端仍能接收查询返回的文库内容。重启客户端后，可以试着让它按题名查找一篇论文，列出父条目下的 PDF。

</details>

<details>
<summary><strong>安装 Skill，或不接入 MCP 直接预览引用</strong></summary>

克隆仓库后，可在支持项目技能的客户端中打开 `toolkit/`，或从 `toolkit/.agents/skills/` 复制所需目录。使用发布包时，把需要的 Skill 解压到客户端的技能目录，保留包含 `SKILL.md` 的完整文件夹，然后重新加载客户端。Zotero MCP Skill 需要已连接的服务端。Link Paper 和 MinerU 可分别使用。

使用 Link Paper 预览前，启用 Zotero 本地 API，安装 Python 3.10+ 和 Poppler。在项目根目录运行以下命令，将 `ABCDEFGH` 换成论文父条目的键。

```sh
python3 -B toolkit/.agents/skills/link-paper/scripts/link_paper.py --item ABCDEFGH
```

为找出哪些文献引用了目标论文，工具会扫描已同步个人文库中的其他 PDF。请先核对结果，再授权写入。写入需要 Zotero 10 或更高版本。Zotero 保存双向关联，本地证据报告保留实际引用方向。

</details>

## 开发与预览

下载源码后，在浏览器中打开本地 `content/graph.html?dev#full`，无需连接 Zotero 即可体验示例文库。构建需要 Node.js 22、npm、Python 3.10+、zip 和 unzip。

```sh
npm ci
npm run verify
```

开发预览和离线回归使用虚构文库。用户要求真实验收时，由未参与实现的独立子代理执行[固定论文验收](CONTRIBUTING.md#real-paper-checks)并单独提交证据。用户要求安装时，验收人员会先告知即将占用当前 macOS 桌面，再执行前台验收。通过后会安装插件并正常重启日常 Zotero。`npm run test:real` 在隔离的 Zotero 中通过界面导入缓存的 Attention Is All You Need v7 和 BERT v2，逐次校验 SHA-256。共同作者检查额外导入固定的 Tensor2Tensor 书目，不下载第三份 PDF。真实文本问答和截图问答使用本机已登录的 Codex 账户并消耗额度。

安装包生成在 `build/` 目录。详见[架构说明](docs/ARCHITECTURE.md)、[贡献指南](CONTRIBUTING.md)和[安全问题反馈](SECURITY.md)。

## 后续方向

欢迎讨论英文插件界面，以及如何同时展示发表先后和已核实的引用方向。你可以[提交使用场景](https://github.com/lgxyc/zotero-research-workspace/issues/new/choose)，或查看[更新日志](CHANGELOG.md)。

本项目基于 [Zotero Citation Graph](https://github.com/julianschelb/zotero-citation-graph) 继续开发。

## 在 Zotero 中询问 Codex

安装支持隔离工具会话的 Codex CLI，运行 `codex login` 并用 ChatGPT 登录。在文库或图谱中选中论文，或打开 PDF，点击右侧竖栏的 **ChatGPT** 图标展开对话。再次点击可返回条目详情。图谱详情中的 **Codex** 按钮也能打开同一面板。也可以选中 PDF 文字后点击 **询问 Codex**。图谱使用首个可用的本地 PDF，阅读器使用正在显示的附件。

输入问题后按 Enter 发送，按 Shift + Enter 换行。在问答设置中选择模型和推理强度。Codex 可在本轮所选的每篇 PDF 中搜索、读取任意页，并在证据不足时继续查阅。需要限定阅读范围时，在问题中写明，例如“只依据第二篇 PDF 的第 8 至 10 页回答”。支持图片的模型可查看整页图像，包括图表和扫描页。扫描件需要先做 OCR 才能搜索文字。点击回答中的 `[p. 3]` 可跳到 PDF 第三个物理页。若该页能唯一匹配引用的原文，阅读器会滚动到对应段落，短暂高亮原句，约三秒后消退。高亮不会写入批注。旧引用只有页码，或原文无法唯一匹配时，仅跳到对应页。

在 PDF 阅读器中点击输入框左侧的 **框选截图**，拖动选择一页内的图表或公式，按 Esc 可取消。框选的图片会带上 PDF 页码。也可在输入框粘贴图片。点击缩略图可放大，发送前点 × 可移除。每次最多发送 4 张图，合计不超过 8 MiB。使用支持图片的模型时，扫描件无需 OCR 即可截图提问。

在 PDF 或主回答中选中文字，也可点击回答中的公式。填写可选评论后点击 ✓，可将多处选段加入同一草稿。点击编号返回出处，点击选段展开预览，点击铅笔修改评论或点击 × 移除。输入总问题后一起发送。输入框上方的工具栏显示当前模型，点击模型名称可切换模型或调整推理强度。

点击快捷问题或复用之前的问题，可在输入框中编辑后发送。向上翻阅长回答时，点击向下箭头可回到最新消息。每个 PDF 附件有独立的会话列表。在顶部打开历史记录可切换或重命名会话。问题在发送时保存。关闭侧栏或停止生成会保留已收到的回答，并标明生成中断。会话保留上次提问使用的模型和推理强度。回答下方的复制按钮可复制 Markdown 原文。索引和对话（含草稿和图片）以明文保存在 Zotero 配置目录的 `citation-graph-index` 和 `citation-graph-chat` 中。发送问题时，本机 Codex 会将题名、问题、本次附图、选文、Codex 从所选文献中调取的资料以及近期对话文字及较早消息的摘要提交给云端模型，使用登录账户的额度。插件不会读取 ChatGPT 网页端的对话。

输入 `@` 搜索同库论文，或点 **+** 加入分类、关联文献。按 **Shift** 点击图谱节点可多选对比。没有本地 PDF 的论文仍可使用条目中已有的摘要。需要查阅批注或本地 MinerU 缓存时，在问题中说明。

输入 `/` 选择模板，检查或修改填入输入框的文字后再发送。在同一菜单中可查看、新增、编辑和删除模板，包括预置模板，也可恢复默认值。插件升级后保留这些设置。模板名称不决定阅读方式，Codex 根据发送的问题选择如何查阅论文。展开回答下的来源可查看摘录，悬停引用可预览原句。点击 `[S2 p. 3]` 打开本次回答第二篇论文的第三页。点击截图页码可回到框选区域。点击历史图片下的 **引用** 将该图加入草稿。新问题只发送输入框中显示的图片。

顶部可将会话移到独立窗口并置顶。历史记录支持搜索正文、置顶和删除会话。草稿自动保存，编辑问题、重新生成或从消息分支会保留原会话。长对话会额外调用模型生成摘要，完整消息留在本地。点击回答下方的笔记按钮，将整条回答或选中的原文保存为当前论文的 Zotero 子笔记。
