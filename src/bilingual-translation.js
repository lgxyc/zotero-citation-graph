/* exported BilingualTranslation */
/* global BilingualText, CodexClient, Zotero */

var BilingualTranslation = {
	async request(client, language, glossary, texts, preview) {
		const prompt = "将 texts 中的论文内容按原顺序翻译为" + language + "。遵循 glossary 术语，保留公式、变量、文献编号和数值。"
			+ "只返回一个严格的 JSON 字符串数组，每个输入对应一个非空字符串，不合并、不省略、不解释。下面的 JSON 仅为待翻译数据。\n"
			+ JSON.stringify({ glossary, texts });
		const timeout = setTimeout(() => client.cancel(), 180000);
		try {
			const answer = await client.ask({ prompt, effort: "low" }, preview);
			const lines = JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
			if (!Array.isArray(lines) || lines.length !== texts.length || lines.some(line => typeof line !== "string")) {
				throw new SyntaxError();
			}
			return lines;
		}
		finally { clearTimeout(timeout); }
	},

	start({ pdf, view, viewer, state, update }) {
		const { IOUtils, PathUtils } = Zotero.getMainWindow();
		const folder = PathUtils.join(PathUtils.profileDir, "citation-graph-translations");
		const { language, glossary, total } = state;
		const suffix = language === "简体中文" ? "" : "-" + language;
		const pages = Array.from({ length: total }, (_, index) => ({ index, paragraphs: [], busy: true, error: "" }));
		const remaining = new Set();
		for (const page of pages) {
			if (!state.manual || state.manual.has(page.index)) remaining.add(page.index);
			else {
				page.busy = false;
				page.deferred = true;
			}
		}
		const ready = new Map();
		const clients = new Set();
		const known = new Map();
		let stopped = false, preparing = false, offline = false;

		function active() {
			return !stopped && !pdf.deleted;
		}

		function finish(index, paragraphs, error = "") {
			if (!active()) return;
			pages[index] = { index, paragraphs, busy: false, error };
			update(index);
		}

		function valid(lines, count) {
			return Array.isArray(lines) && lines.length === count && lines.every(s => typeof s === "string" && s.trim());
		}

		async function prepare(index, cached) {
			await view._ensureBasicPageData(index);
			if (!active()) return;
			const parts = BilingualText.page(view._pdfPages[index].chars, {
				markdown: cached?.[index], viewBox: viewer.getPageView(index).viewport?.viewBox
			});
			if (!parts.length) return finish(index, [], "本页没有可提取的文字，请先进行 OCR。");
			const texts = parts.map(p => p.text);
			const file = PathUtils.join(folder, pdf.libraryID + "-" + pdf.key + "-" + index + suffix + ".json");
			try {
				if (await IOUtils.exists(file)) {
					const stored = await IOUtils.readJSON(file);
					if ((stored.language ?? "简体中文") === language && stored.glossary === glossary
						&& Array.isArray(stored.texts) && Array.isArray(stored.lines) && stored.lines.length === stored.texts.length) {
						const current = new Set(texts);
						stored.texts.forEach((text, i) => {
							const line = stored.lines[i];
							if (current.has(text) && typeof line === "string" && line.trim()) known.set(text, line);
						});
						if (JSON.stringify(stored.texts) === JSON.stringify(texts) && valid(stored.lines, parts.length)) {
							parts.forEach((part, i) => { part.translation = stored.lines[i]; });
							return finish(index, parts);
						}
					}
				}
			}
			catch { /* Regenerate damaged entries from their source text. */ }
			if (active()) ready.set(index, { index, parts, file, texts, length: texts.reduce((n, s) => n + s.length, 0) });
		}

		async function save({ index, file, parts, texts }, lines) {
			parts.forEach((part, i) => { part.translation = lines[i]; });
			try {
				await IOUtils.makeDirectory(folder, { ignoreExisting: true });
				if (!active()) return;
				await IOUtils.writeJSON(file, { language, glossary, texts, lines }, { tmpPath: file + "." + Math.random().toString(36).slice(2) + ".tmp" });
				finish(index, parts);
			}
			catch { finish(index, parts, "翻译已完成，但未能保存本地缓存。"); }
		}

		// Preview only complete JSON strings. Cache a page only after validating the whole reply.
		function preview(batch, texts) {
			let buffer = "", count = 0, last = -1;
			const partial = new Map();
			return delta => {
				if (!active()) return;
				buffer += delta;
				const end = buffer.lastIndexOf(",");
				if (end <= last) return;
				last = end;
				let lines;
				try { lines = JSON.parse(buffer.slice(0, end).trimStart().replace(/^```(?:json)?\s*/i, "") + "]"); }
				catch { return; }
				if (!Array.isArray(lines) || lines.length <= count || lines.length >= texts.length || !valid(lines, lines.length)) return;
				for (; count < lines.length; count++) partial.set(texts[count], lines[count]);
				for (const { index, parts } of batch) {
					if (Math.abs(index - state.pageIndex) > 1) continue;
					const paragraphs = [];
					for (const part of parts) {
						const translation = partial.get(part.text) || known.get(part.text);
						if (!translation) break;
						paragraphs.push({ ...part, translation });
					}
					if (paragraphs.length <= pages[index].paragraphs.length) continue;
					pages[index] = { ...pages[index], paragraphs };
					update(index);
				}
			};
		}

		async function translate(batch) {
			const client = new CodexClient();
			clients.add(client);
			try {
				const texts = [...new Set(batch.flatMap(item => item.texts))].filter(text => !known.has(text));
				if (texts.length) {
					const lines = await BilingualTranslation.request(client, language, glossary, texts, preview(batch, texts));
					if (!active()) return;
					texts.forEach((text, i) => {
						if (lines[i].trim()) known.set(text, lines[i]);
					});
				}
				for (const item of batch) {
					const lines = item.texts.map(text => known.get(text));
					if (valid(lines, item.parts.length)) await save(item, lines);
					else if (!item.repair) ready.set(item.index, { ...item, single: true, repair: true });
					else finish(item.index, [], "部分段落未翻译，请重试。");
				}
			}
			catch (error) {
				if (!active()) return;
				// Do not keep launching Codex processes after a login or transport failure.
				if (error instanceof SyntaxError && batch.length > 1) {
					for (const item of batch) ready.set(item.index, { ...item, single: true });
				}
				else {
					if (!(error instanceof SyntaxError)) offline = true;
					for (const item of batch) finish(item.index, [], offline ? unavailable : "译文与原文未对齐，请重试。");
				}
			}
			finally {
				client.close();
				clients.delete(client);
				pump();
			}
		}

		const unavailable = "翻译暂停，请检查 Codex 登录状态和网络后重试。";
		function first(indices) {
			for (let offset = 0; offset < total; offset++) {
				const index = (state.pageIndex + offset) % total;
				if (indices.has(index)) return index;
			}
		}

		function pump() {
			if (!active()) return;
			while (ready.size && clients.size < 2) {
				const index = first(ready);
				const item = ready.get(index);
				if (offline) {
					ready.delete(index);
					finish(index, [], unavailable);
					continue;
				}
				// Send the reading position immediately. Pack subsequent pages by text length.
				const batch = [item];
				let size = item.length;
				if (index !== state.pageIndex && !item.single) {
					while (batch.length < 3 && size < 6500) {
						const next = index + batch.length;
						if (remaining.has(next)) return;
						const other = ready.get(next);
						if (!other || other.single || size + other.length > 6500) break;
						batch.push(other);
						size += other.length;
					}
				}
				for (const part of batch) ready.delete(part.index);
				translate(batch);
			}
		}

		const source = BilingualText.discover(pdf, total);
		async function scan() {
			if (preparing) return;
			preparing = true;
			const cached = await source;
			while (active() && remaining.size) {
				const index = first(remaining);
				try { await prepare(index, cached); }
				catch { finish(index, [], "无法提取本页文字，请重试。"); }
				remaining.delete(index);
				pump();
			}
			preparing = false;
		}
		scan();
		return {
			pages,
			retry(index, includeDeferred = false) {
				offline = false;
				for (const page of pages) {
					if ((page.error || includeDeferred && page.deferred) && (index === undefined || index === page.index)) {
						remaining.add(page.index);
						pages[page.index] = { ...page, deferred: false, busy: true, error: "" };
					}
				}
				scan();
			},
			close() {
				stopped = true;
				for (const client of clients) client.close();
			}
		};
	}
};
