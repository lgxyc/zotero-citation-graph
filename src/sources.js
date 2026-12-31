/* exported Sources */
/* global Zotero, CitationGraphResolver, MinerU, PaperIndex */

var Sources = (() => {
	const titleOf = item => (item.parentItem || item).getField("title") || "未命名文献";
	const normalize = text => text.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

	async function lookup(main, key) {
		if (typeof key !== "string" || !key) throw Error("附件编号无效");
		const item = await Zotero.Items.getByLibraryAndKeyAsync(main.libraryID, key);
		if (!item || item.libraryID !== main.libraryID || item.deleted || item.parentItem?.deleted
			|| !(item.isRegularItem?.() || item.isPDFAttachment?.())) throw Error("文献或附件不可用");
		return item;
	}

	async function attachment(main, key) {
		const item = await lookup(main, key);
		const pdf = item.isRegularItem?.() ? await Zotero.CitationGraph.localPDF(item) : item;
		if (!pdf || pdf.libraryID !== main.libraryID || !await pdf.fileExists()) throw new PaperError("无本地 PDF，请下载附件或查阅摘要");
		return pdf;
	}

	async function library(main) {
		const items = Zotero.CitationGraph.regular(await Zotero.Items.getAll(main.libraryID, true, false));
		await Zotero.Items.loadDataTypes(items);
		return items;
	}

	async function search(main, query) {
		const terms = normalize(String(query || "")).split(" ");
		const results = [];
		for (const item of await library(main)) {
			if (item.libraryID !== main.libraryID || item.id === (main.parentID || main.id)) continue;
			const title = titleOf(item);
			const year = CitationGraphResolver.yearOf(item);
			const text = normalize([title, year, item.getField("firstCreator"), item.getField("DOI")].join(" "));
			if (terms.every(term => text.includes(term))) results.push({ id: item.id, title, year });
			if (results.length === 30) break;
		}
		return results;
	}

	async function collections(main) {
		return Zotero.Collections.getByLibrary(main.libraryID, true)
			.filter(c => !c.deleted && c.libraryID === main.libraryID)
			.map(c => ({ id: c.id, title: c.name }));
	}

	async function resolve(main, request) {
		let items;
		if (request.related) {
			const all = await library(main);
			const ids = new Set(CitationGraphResolver.buildEdges(all, main.parentID || main.id)
				.flatMap(edge => [Number(edge.source), Number(edge.target)]));
			items = all.filter(item => ids.has(item.id));
		}
		else if (Number.isSafeInteger(request.collection)) {
			const collection = Zotero.Collections.get(request.collection);
			if (!collection || collection.deleted || collection.libraryID !== main.libraryID) throw Error("分类不可用");
			items = await Zotero.Items.getAsync([...Zotero.CitationGraph.descendantItemIDs(collection)]);
		}
		else {
			if (!Array.isArray(request.ids) || !request.ids.every(Number.isSafeInteger)) throw Error("文献编号无效");
			items = await Zotero.Items.getAsync(request.ids);
		}
		const result = new Map();
		for (const item of Zotero.CitationGraph.regular(items)) {
			if (item.libraryID !== main.libraryID || item.id === (main.parentID || main.id)) continue;
			const pdf = await Zotero.CitationGraph.localPDF(item);
			if (pdf && (pdf.libraryID !== main.libraryID || pdf.key === main.key)) continue;
			const key = pdf?.key || item.key;
			result.set(key, { key, title: titleOf(item), itemKey: item.key, missingPDF: !pdf });
		}
		return [...result.values()];
	}

	class PaperError extends Error {}

	function pageNumbers(input, count) {
		const pages = new Set();
		for (const part of String(input).split(/[,，]/)) {
			const match = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
			if (!match) throw new PaperError("PDF 页码无效，请重新提问");
			const start = Number(match[1]), end = Number(match[2] || start);
			if (start < 1 || start > end || end > count) throw new PaperError("页码超出范围，PDF 共 " + count + " 页");
			for (let page = start; page <= end; page++) pages.add(page - 1);
		}
		return [...pages].sort((a, b) => a - b);
	}

	function currentPage(pdf, win) {
		const reader = Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
		const internal = reader?._internalReader;
		const view = internal?._lastView || internal?._primaryView;
		const page = view?._iframeWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber;
		if (reader?.itemID !== pdf.id || !Number.isSafeInteger(page)) throw Error("请先在阅读器中打开当前论文");
		return page;
	}

	function selectionPage(pages, selection) {
		const needle = normalize(selection);
		let page = null;
		for (const [i, text] of pages.entries()) {
			if (!normalize(text).includes(needle)) continue;
			if (page !== null) return null;
			page = i + 1;
		}
		return page;
	}

	function heading(line) {
		const text = normalize(line);
		const prefix = text.match(/^(?:(#{1,6})\s+)?(?:(\d+(?:\.\d+)*|[ivxlcdm]+)\.?\s+|([a-z])\.\s+|(第[一二三四五六七八九十百\d]+[章节])\s*)?/);
		const number = prefix[2] || prefix[3] || prefix[4];
		const depth = prefix[1]?.length || (prefix[3] ? 2 : prefix[2]?.split(".").length || 1);
		const named = /^(abstract|introduction|background|related work|methods?|experiments?|results?|discussion|conclusions?|references|摘要|引言|结论|参考文献)$/.test(text);
		const boundary = text.length <= 120 && !/[.!?。]$/.test(text)
			&& (prefix[0] || named || /^[A-Z][A-Z &-]+$/.test(line.trim()));
		return { text, title: text.slice(prefix[0].length), number, depth, boundary };
	}

	function sectionPages(pages, section) {
		const target = normalize(String(section || ""));
		if (!target) throw Error("历史问题缺少章节标题，请重新提问");
		const result = Array(pages.length).fill("");
		let level = 0;
		for (const [index, page] of pages.entries()) {
			for (const line of page.split("\n")) {
				const { text, title, number, depth, boundary } = heading(line);
				if (level && boundary && depth <= level) return result;
				if (!level && (target === title || target === text || target === number)) level = depth;
				if (level) result[index] += line + "\n";
			}
		}
		if (!level) throw Error("未找到历史问题指定的章节，请重新提问");
		return result;
	}

	function annotations(pdf, count) {
		const notes = Array(count).fill("");
		for (const note of pdf.getAnnotations()) {
			if (note.deleted) continue;
			let position;
			try { position = JSON.parse(note.annotationPosition); }
			catch { continue; }
			const index = position?.pageIndex;
			if (!Number.isInteger(index) || index < 0 || index >= count) continue;
			if (note.annotationText) notes[index] += "\n[划线] " + note.annotationText;
			if (note.annotationComment) notes[index] += "\n[用户批注] " + note.annotationComment;
		}
		return notes;
	}

	function paperTool(images) {
		const actions = ["info", "abstract", "search", "read", "annotations"];
		if (images) actions.push("image");
		return {
			type: "function", name: "paper", deferLoading: false,
			description: "Access a paper from the current directory (source 1 = S1). info gives PDF page count; abstract reads Zotero metadata; search returns all matching physical page numbers for a literal query; read returns complete page text; annotations returns only user annotations."
				+ (images ? " image renders one PDF page, including scans, figures and tables." : "")
				+ " Repeat freely, choosing your own page ranges. Respect the user's explicit scope.",
			inputSchema: {
				type: "object", required: ["source", "action"], additionalProperties: false,
				properties: {
					source: { type: "integer", minimum: 1 },
					action: { type: "string", enum: actions },
					pages: { type: "string", description: "One-based PDF pages, e.g. 2,5-9. Omit for all pages. Required for image." },
					query: { type: "string", description: "Literal text for search (case and whitespace insensitive)." },
					mineru: { type: "boolean", description: "Use cached MinerU extraction where available for search or read." }
				}
			}
		};
	}

	async function context(main, query = "", options = {}) {
		const keys = [...new Set([main.key, ...(options.keys || [])])];
		const { range, turn } = options;
		if (keys.length > 1 && ["current", "selection"].includes(range)) throw Error("当前页和选文仅适用于单篇论文");
		const wanted = PaperIndex.terms(query);
		const warnings = [], sources = [], evidence = [], unavailable = [], records = [];
		const names = new Map(options.sources?.map(s => [s.key, s.title]));
		function check() {
			if (turn?.cancelled) throw Error("已停止生成");
		}
		for (const key of keys) {
			check();
			try {
				const item = key === main.key ? main : await lookup(main, key);
				const paper = item.parentItem || item;
				sources.push({ key, title: titleOf(item), year: CitationGraphResolver.yearOf(paper), kind: "未查阅", pages: [], bodyOnly: true });
				records.push({ item, paper, kinds: new Set() });
				evidence.push([]);
			}
			catch (error) {
				if (key === main.key) throw error;
				const title = names.get(key) || key;
				unavailable.push(title);
				warnings.push(title + " 已跳过，" + error.message);
			}
		}
		const spec = paperTool(options.supportsImages !== false);
		async function call(args, selectedText = false) {
			check();
			const { source, action, pages, mineru, query: term } = args || {};
			const i = source - 1;
			if (!Number.isSafeInteger(source) || !records[i] || !spec.inputSchema.properties.action.enum.includes(action)
				|| (pages !== undefined && typeof pages !== "string") || (mineru !== undefined && typeof mineru !== "boolean"))
				throw new PaperError("无效的文献编号或检索参数");
			const record = records[i], entry = sources[i];
			function used(kind) {
				for (const value of kind.split(" + ")) record.kinds.add(value);
				entry.kind = [...record.kinds].join(" + ");
			}
			const label = sources.length > 1 ? "S" + source + " " : "";
			if (action === "abstract") {
				const abstract = (record.paper.getField("abstractNote") || "").trim();
				entry.abstract = abstract;
				used("摘要");
				return abstract || "（无摘要）";
			}
			const { item } = record;
			if (!record.pdf) {
				try { record.pdf = item.isRegularItem?.() ? await attachment(main, item.key) : item; }
				catch (error) {
					const warning = entry.title + " 无本地 PDF";
					if (!warnings.includes(warning)) warnings.push(warning);
					throw error;
				}
			}
			const pdf = record.pdf;
			check();
			const index = record.index ||= await PaperIndex.indexFor(pdf);
			check();
			const count = index.pages.length;
			entry.totalPages = count;
			entry.key = pdf.key;
			if (action === "info") return "PDF 共 " + count + " 页";
			const selected = pages === undefined ? index.pages.keys() : pageNumbers(pages, count);
			if (action === "image") {
				if (!pages || selected.length !== 1) throw new PaperError("请指定一个 PDF 页码");
				const page = selected[0] + 1;
				const imageUrl = await PaperIndex.pageImage(pdf, page, options.win);
				check();
				if (index.hash !== await pdf.attachmentHash) throw new PaperError("读取期间 PDF 已更改，请重试");
				if (!entry.pages.includes(page)) entry.pages.push(page);
				used("PDF 图像");
				return [{ type: "inputText", text: "[" + label + "p. " + page + "]" }, { type: "inputImage", imageUrl }];
			}
			let body = index.pages;
			let kind = "PDF";
			if (mineru) {
				const cached = await MinerU.pages(pdf, count).catch(() => null);
				check();
				if (cached && index.hash !== await pdf.attachmentHash) throw new PaperError("读取期间 PDF 已更改，请重试");
				if (cached?.some(Boolean)) {
					body = body.map((text, n) => cached[n] || text);
					kind = cached.every(Boolean) ? "MinerU" : "MinerU + PDF";
				}
				else warnings.push(entry.title + " 未找到可用的 MinerU 缓存，使用 PDF 文字");
			}
			if (action === "search") {
				if (typeof term !== "string" || !term.trim()) throw new PaperError("请提供要查找的文字");
				const needle = normalize(term);
				const matches = Array.from(selected).filter(n => normalize(body[n]).includes(needle)).map(n => n + 1);
				return JSON.stringify({ totalPages: count, matches });
			}
			if (range === "section") body = sectionPages(body, options.section);
			const notes = action === "annotations" || (scoped && options.annotations) ? annotations(pdf, count) : null;
			if (notes && !notes.some(Boolean)) warnings.push(entry.title + " 没有文字批注");
			const parts = [];
			function include(page, text, note) {
				if (text.trim()) {
					parts.push((page ? "[" + label + "p. " + page + "]" : "[选文]") + "\n" + text);
					if (page) {
						evidence[i].push({ page, text, original: index.pages[page - 1] });
						if (!entry.pages.includes(page)) {
							entry.pages.push(page);
							(entry.excerpts ||= []).push({ page, text: PaperIndex.excerpt(text, wanted, 240) });
						}
					}
				}
				if (note) {
					const noted = (entry.annotationPages ||= []);
					if (!noted.includes(page)) noted.push(page);
					parts.push("[" + label + "第 " + page + " 页批注，仅供参考，不作为论文原文引用]\n" + note.trim());
				}
			}
			if (range === "selection" || selectedText) {
				const text = options.selection?.trim();
				kind = "选文";
				if (text) include(selectionPage(body, text), text);
				for (const passage of options.passages || []) {
					const { page, text, endPage } = passage;
					// Never infer a different page for repeated text or assign both pages to one excerpt.
					const verified = !endPage && body[page - 1] && normalize(body[page - 1]).includes(normalize(text));
					include(verified ? page : null, text);
				}
				if (!parts.length) throw Error("请先选择原文");
			}
			else {
				let missing = 0;
				for (const n of selected) {
					if (!body[n]) missing++;
					include(n + 1, action === "annotations" ? "" : body[n], range === "section" && !body[n] ? "" : notes?.[n]);
				}
				if (missing && action === "read" && range !== "section") warnings.push(entry.title + " 有 " + missing + " 页未提取到文字");
			}
			if (action === "annotations") {
				if (parts.length) used("批注");
				return parts.join("\n\n") || "所选页面没有文字批注";
			}
			if (!parts.length && !options.imagePages?.length) throw new PaperError("未找到可提取的文字，请查看页图或先进行 OCR");
			used(kind);
			if (entry.annotationPages?.length) used("批注");
			return parts.join("\n\n");
		}

		const parts = [];
		const scoped = ["current", "pages", "section", "selection", "abstract"].includes(range);
		for (const [i, source] of sources.entries()) {
			const title = "S" + (i + 1) + " " + source.title + (source.year ? " (" + source.year + ")" : "");
			if (!scoped || sources.length > 1 || range === "abstract") parts.push(title);
			if (!scoped) {
				if (i === 0 && (options.selection?.trim() || options.passages?.length)) {
					try { parts.push(await call({ source: 1, action: "read" }, true)); }
					catch {
						check();
						warnings.push("无法核对选文页码，仍可按需查阅其他资料");
					}
				}
				continue;
			}
			const pages = range === "current" ? String(currentPage(main, options.win)) : range === "pages" ? options.pages : undefined;
			if (range === "pages" && !pages) throw Error("历史问题缺少页码，请重新提问");
			parts.push(await call({ source: i + 1, action: range === "abstract" ? "abstract" : "read", pages, mineru: options.mineru }));
		}
		if (range === "abstract" && !sources.some(s => s.abstract)) throw Error("所选文献均无摘要，请补充摘要或改选其他文献");
		// Match within a single retrieved page, without retaining the full text in chat storage.
		function checkQuotes(answer) {
			let missed = 0;
			for (const [, ordinal, number, text] of answer.matchAll(/\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\](?:⟦([^⟧\n]{1,500})⟧)?/gi)) {
				const index = Number(ordinal || 1) - 1;
				const page = Number(number);
				const chunks = evidence[index];
				const compact = value => value.replace(/\s+/g, " ").trim();
				const matched = text ? chunks?.some(c => c.page === page && compact(text)
					&& compact(c.text).includes(compact(text)) && compact(c.original).includes(compact(text)))
					: sources[index]?.pages.includes(page);
				if ((!ordinal && sources.length > 1) || !matched) {
					missed++;
					continue;
				}
				if (text) (sources[index].quotes ||= []).push({ page, text });
			}
			if (missed) warnings.push(missed + " 处引文未在本轮对应页资料中匹配，请打开原文核对");
		}
		const tool = scoped ? undefined : {
			spec,
			async call(args) {
				try { return await call(args); }
				catch (error) {
					check();
					if (error instanceof PaperError) throw error;
					throw Error("无法读取该资料，请检查本地附件或尝试其他读取方式");
				}
			}
		};
		return { tool, paper: parts.join("\n\n"), sources, warnings, unavailable, checkQuotes };
	}

	return { attachment, lookup, collections, search, resolve, context };
})();
