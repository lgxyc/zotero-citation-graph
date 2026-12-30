# Third-party notices

The original graph plugin’s MIT copyright notice is preserved in [LICENSE](LICENSE).

The plugin bundles [D3 7.9.0](https://github.com/d3/d3/releases/tag/v7.9.0) in [content/lib/d3.min.js](content/lib/d3.min.js). Copyright 2010–2023 Mike Bostock. The [ISC license](content/lib/LICENSE-d3.txt) accompanies the bundle.

The [Zotero MCP server and CLI](.agents/mcp/zotero-mcp/README.md) are adapted from [54yyyu/zotero-mcp](https://github.com/54yyyu/zotero-mcp), version 0.17.3. Copyright (c) 2025 Zotero MCP Contributors. The [MIT license](.agents/mcp/zotero-mcp/LICENSE) accompanies the server. The separate Zotero Agent chat plugin is not included.

The paper chat renders Markdown with [markdown-it 15.2.2](https://github.com/markdown-it/markdown-it) and mathematical expressions with [KaTeX 0.19.4](https://github.com/KaTeX/KaTeX). The bundled browser distributions include the MIT licenses for [markdown-it](content/lib/chat/markdown-it.LICENSE.txt) and [KaTeX](content/lib/chat/katex.LICENSE.txt).

## Paper chat

The following adaptations use native DOM controls, the local Markdown parser and KaTeX. The reader and chat use [Lucide icons](https://github.com/lucide-icons/lucide) ([license](content/lib/chat/lucide.LICENSE.txt)).

- [Agentero, c309167](https://github.com/poco-ai/Agentero/blob/c3091671b66e114913e95447e6c09881c948e22c/src/lib/agent/composer-state.ts) provides `applyStarterPrompt` in [chat-controls.js](content/chat-controls.js). This adaptation also supports a template after existing text. Zotero stores references outside the text field. Copyright (c) 2026 poco-ai. [MIT license](content/lib/chat/agentero.LICENSE.txt).
- The [assistant-ui ChatGPT example, c6c05dc](https://github.com/assistant-ui/assistant-ui/blob/c6c05dc5812fbda4c0acb6af3a122e4fc6f50ac8/apps/docs/components/pages/examples/chatgpt.tsx) and [ActionBarMore](https://github.com/assistant-ui/assistant-ui/tree/c6c05dc5812fbda4c0acb6af3a122e4fc6f50ac8/packages/react/src/primitives/actionBarMore) inform the thread and composer layout, message actions and overflow menu in [chat.css](content/chat.css) and [chat-controls.js](content/chat-controls.js). The plugin handles focus and keyboard navigation with native buttons and popovers. [MIT license](content/lib/chat/assistant-ui.LICENSE.txt).
- [@shadcn/react 0.3.1, 00d00f6](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/packages/react/src/message-scroller/geometry.ts) provides the MessageScroller viewport and scroll limit calculations in [chat-scroll.js](content/chat-scroll.js). The adapted scroller anchors the first visible paragraph or text range when a pane changes width. Copyright (c) 2023 shadcn. [MIT license](content/lib/chat/shadcn.LICENSE.txt).
- [Streamdown 2.8.4, 3cb4202](https://github.com/vercel/streamdown/blob/3cb4202e9ee92632a9b3e986fb8cfb0639403bd1/packages/streamdown/lib/parse-blocks.tsx) provides the append check, stable block prefix and tail parsing algorithm adapted in [chat-renderer.js](content/chat-renderer.js). The plugin tracks markdown-it source maps and DOM nodes per answer and rechecks page citations as evidence changes. Copyright 2023 Vercel, Inc. [Apache License 2.0](content/lib/chat/streamdown.LICENSE.txt).
