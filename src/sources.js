/* exported Sources */
/* global Zotero, CitationGraphResolver, MinerU, PaperIndex */

var Sources = (() => {
	const titleOf = item => (item.parentItem || item).getField("title") || "未命名文献";
	const normalize = text => text.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

	async function attachment(main, key) {
		if (typeof key !== "string" || !key) throw Error("附件编号无效");
		const pdf = await Zotero.Items.getByLibraryAndKeyAsync(main.libraryID, key);
		if (!pdf || pdf.libraryID !== main.libraryID || pdf.deleted || pdf.parentItem?.deleted
			|| !pdf.isPDFAttachment() || !await pdf.fileExists()) throw Error("文献 PDF 不可用，请检查本地附件");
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
			if (item.libraryID !== main.libraryID || item.id === main.parentID) continue;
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
			if (item.libraryID !== main.libraryID || item.id === main.parentID) continue;
			const pdf = await Zotero.CitationGraph.localPDF(item);
			if (pdf?.libraryID === main.libraryID && pdf.key !== main.key) result.set(pdf.key, { key: pdf.key, title: titleOf(item) });
		}
		return [...result.values()];
	}

	function pageNumbers(input, count) {
		const pages = new Set();
		for (const part of String(input).split(/[,，]/)) {
			const match = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
			if (!match) throw Error("请输入 PDF 页码，如 1-3, 5");
			const start = Number(match[1]), end = Number(match[2] || start);
			if (start < 1 || start > end || end > count) throw Error("页码超出范围，PDF 共 " + count + " 页");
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
		if (!target) throw Error("请输入章节标题");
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
		if (!level) throw Error("未找到章节，请核对标题或指定页码");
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

	async function read(pdf, wanted, options, warnings, budget) {
		const { range = "auto", imagePages = [] } = options;
		const title = titleOf(pdf);
		let index = await PaperIndex.indexFor(pdf);
		const count = index.pages.length;
		let pages = index.pages;
		let kind = "PDF";
		if (range === "selection") {
			const selection = options.selection?.trim();
			if (!selection) throw Error("请先选择原文");
			const page = selectionPage(pages, selection);
			return { key: pdf.key, title, kind: "选文", chunks: [{ page, text: selection }] };
		}
		if (options.mineru) {
			const cached = await MinerU.pages(pdf, count).catch(() => null);
			if (cached && index.hash !== await pdf.attachmentHash) throw Error("读取期间 PDF 已更改，请重试");
			if (cached?.some(Boolean)) {
				pages = pages.map((text, i) => cached[i] || text);
				kind = cached.every(Boolean) ? "MinerU" : "MinerU + PDF";
			}
			else warnings.push(title + " 未找到可用的 MinerU 缓存，使用 PDF 文字");
		}
		if (range === "section") pages = sectionPages(pages, options.section);
		let notes;
		if (options.annotations) {
			notes = annotations(pdf, count);
			if (notes.some(Boolean)) {
				pages = pages.map((page, i) => page || range !== "section" ? page + notes[i] : "");
				kind += " + 批注";
			}
			else warnings.push(title + " 没有文字批注");
		}
		if (range === "auto" && pages !== index.pages) index = PaperIndex.build(pages);
		let selected;
		if (range === "current") selected = pageNumbers(currentPage(pdf, options.win), count);
		else if (range === "pages") selected = pageNumbers(options.pages, count);
		else if (range === "auto") {
			const ranked = PaperIndex.rank(index, wanted, imagePages);
			if (notes) {
				const priority = i => imagePages.includes(i + 1) ? 2 : Number(!!notes[i]);
				ranked.sort((a, b) => priority(b) - priority(a));
			}
			selected = ranked.slice(0, Math.max(1, Math.min(6, Math.floor(budget / 1200))));
			selected.sort((a, b) => a - b);
		}
		else if (range === "section" || range === "full") selected = pages.map((_, i) => i);
		else throw Error("无法识别阅读范围");
		selected = selected.filter(i => pages[i]);
		if (!selected.length && !imagePages.length) throw Error("所选范围没有可提取的文字，请先进行 OCR");
		const limit = Math.floor(budget / Math.max(1, selected.length));
		const chunks = selected.map(i => ({ page: i + 1, text: pages[i] }));
		if (range === "auto" && chunks.some(c => c.text.length > limit)) {
			warnings.push(title + " 已提取相关片段");
			for (const chunk of chunks) chunk.text = PaperIndex.excerpt(chunk.text, wanted, limit);
		}
		return { key: pdf.key, title, kind, chunks };
	}

	async function context(main, query = "", options = {}) {
		const keys = [...new Set(options.keys || [])].filter(key => key !== main.key);
		if (keys.length && ["current", "selection"].includes(options.range)) throw Error("当前页和选文仅适用于单篇论文");
		const wanted = PaperIndex.terms(query);
		const warnings = [], sources = [], evidence = [];
		const budget = Math.floor(120000 / (keys.length + 1));
		if (budget < 200) throw Error("所选文献过多，请缩小范围至 600 篇以内");
		for (const key of [main.key, ...keys]) {
			if (options.turn?.cancelled) throw Error("已停止生成");
			try {
				const pdf = key === main.key ? main : await attachment(main, key);
				const config = pdf === main ? options : { ...options, imagePages: [] };
				const { chunks, ...source } = await read(pdf, wanted, config, warnings, budget);
				source.year = CitationGraphResolver.yearOf(pdf.parentItem || pdf);
				evidence.push(chunks);
				source.pages = chunks.map(c => c.page).filter(Boolean);
				source.excerpts = chunks.filter(c => c.page).slice(0, 6).map(({ page, text }) => ({ page, text: PaperIndex.excerpt(text, wanted, 240) }));
				sources.push(source);
			}
			catch (error) {
				if (key === main.key) throw error;
				warnings.push(key + " 已跳过，" + error.message);
			}
		}
		const parts = [];
		for (const [i, chunks] of evidence.entries()) {
			const label = sources.length > 1 ? "S" + (i + 1) + " " : "";
			if (label) parts.push(label + sources[i].title + (sources[i].year ? " (" + sources[i].year + ")" : ""));
			for (const { page, text } of chunks) parts.push((page ? "[" + label + "p. " + page + "]" : "[选文]") + "\n" + text);
		}
		// Match within a single retrieved page, without retaining the full text in chat storage.
		function checkQuotes(answer) {
			let missed = 0;
			for (const [, ordinal, number, text] of answer.matchAll(/\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\]⟦([^⟧\n]{1,500})⟧/gi)) {
				const index = Number(ordinal || 1) - 1;
				const page = Number(number);
				const chunk = evidence[index]?.find(c => c.page === page);
				const compact = value => value.replace(/\s+/g, " ").trim();
				if (!chunk || !compact(text) || !compact(chunk.text).includes(compact(text))) {
					missed++;
					continue;
				}
				(sources[index].quotes ||= []).push({ page, text });
			}
			if (missed) warnings.push(missed + " 处引文未在本轮对应页资料中匹配，请打开原文核对");
		}
		return { paper: parts.join("\n\n"), sources, warnings, checkQuotes };
	}

	return { attachment, collections, search, resolve, context };
})();
