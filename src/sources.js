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
		if (!pdf || pdf.libraryID !== main.libraryID || !await pdf.fileExists()) throw Error("无本地 PDF，请下载附件或使用 /摘要初筛");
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

	function pageNumbers(input, count) {
		const pages = new Set();
		for (const part of String(input).split(/[,，]/)) {
			const match = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
			if (!match) throw Error("历史问题的 PDF 页码无效，请重新提问");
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

	async function read(pdf, wanted, options, warnings, budget) {
		const { range = "auto", imagePages = [] } = options;
		const title = titleOf(pdf);
		let index = await PaperIndex.indexFor(pdf);
		const count = index.pages.length;
		const original = index.pages;
		let pages = original;
		let kind = "PDF";
		if (range === "selection") {
			const selection = options.selection?.trim();
			if (!selection) throw Error("请先选择原文");
			const page = selectionPage(pages, selection);
			return { key: pdf.key, title, kind: "选文", totalPages: count, chunks: [{ page, text: selection, original: original[page - 1] }] };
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
		const body = pages;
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
		else throw Error("无法识别历史问题的检索设置，请重新提问");
		selected = selected.filter(i => pages[i]);
		if (!selected.length && !imagePages.length) throw Error("未找到可提取的文字，请先进行 OCR");
		const covered = selected.filter(i => body[i].trim()).length;
		if (range === "full" && covered < count) warnings.push(title + " 有 " + (count - covered) + " 页未提取到文字");
		if (covered < selected.length) warnings.push(title + " 的部分页面只有批注，不能作为论文原文引用");
		const limit = Math.floor(budget / Math.max(1, selected.length));
		// Annotations affect retrieval, but never enter the text used for quotation checks.
		let partial = false;
		const chunks = selected.map(i => {
			let text = body[i], note = notes?.[i] || "";
			if (range === "auto" && text.length + note.length > limit) {
				partial = true;
				const noteLimit = Math.max(limit - text.length, Math.floor(limit / 2));
				note = PaperIndex.excerpt(note, wanted, noteLimit);
				text = PaperIndex.excerpt(text, wanted, limit - note.length);
			}
			return { page: i + 1, text, note, original: original[i] };
		});
		if (partial) warnings.push(title + " 已提取相关片段");
		return { key: pdf.key, title, kind, totalPages: count, partial, chunks };
	}

	async function context(main, query = "", options = {}) {
		const keys = [...new Set(options.keys || [])].filter(key => key !== main.key);
		if (keys.length && ["current", "selection"].includes(options.range)) throw Error("当前页和选文仅适用于单篇论文");
		const wanted = PaperIndex.terms(query);
		const warnings = [], sources = [], evidence = [], unavailable = [];
		const abstracts = options.range === "abstract";
		const names = new Map(options.sources?.map(s => [s.key, s.title]));
		const budget = Math.floor(120000 / (keys.length + 1));
		if (budget < 200) throw Error("所选文献过多，请缩小范围至 600 篇以内");
		for (const key of [main.key, ...keys]) {
			if (options.turn?.cancelled) throw Error("已停止生成");
			try {
				if (abstracts) {
					const item = key === main.key ? main : await lookup(main, key);
					const paper = item.parentItem || item;
					const title = titleOf(item);
					const abstract = (paper.getField("abstractNote") || "").trim();
					if (!abstract) warnings.push(title + " 缺少摘要，不能据此判断");
					if (abstract.length > budget) warnings.push(title + " 摘要过长，仅发送前 " + budget + " 个字符");
					evidence.push(abstract ? [{ text: abstract.slice(0, budget) }] : []);
					sources.push({ title, key: paper.key, kind: "摘要", pages: [], abstract: abstract.slice(0, budget) });
					continue;
				}
				const pdf = key === main.key && !main.isRegularItem?.() ? main : await attachment(main, key);
				const config = key === main.key ? options : { ...options, imagePages: [] };
				const { chunks, ...source } = await read(pdf, wanted, config, warnings, budget);
				source.year = CitationGraphResolver.yearOf(pdf.parentItem || pdf);
				evidence.push(chunks);
				const readable = chunks.filter(c => c.page && c.text.trim());
				source.pages = readable.map(c => c.page);
				source.excerpts = readable.slice(0, 6).map(({ page, text }) => ({ page, text: PaperIndex.excerpt(text, wanted, 240) }));
				source.bodyOnly = true;
				sources.push(source);
			}
			catch (error) {
				if (key === main.key && (!keys.length || options.imagePages?.length || options.selection)) throw error;
				const title = key === main.key ? titleOf(main) : names.get(key) || key;
				unavailable.push(title);
				warnings.push(title + " 已跳过，" + error.message);
			}
		}
		if (!sources.length) throw Error(warnings.join("\n"));
		if (abstracts && !evidence.some(chunks => chunks.length)) throw Error("所选文献均无摘要，请补充摘要或改选其他文献");
		const parts = [];
		for (const [i, chunks] of evidence.entries()) {
			const label = sources.length > 1 || abstracts ? "S" + (i + 1) + " " : "";
			if (label) parts.push(label + sources[i].title + (sources[i].year ? " (" + sources[i].year + ")" : ""));
			if (abstracts) {
				parts.push(chunks[0]?.text || "（无摘要）");
				continue;
			}
			for (const { page, text, note } of chunks) {
				if (text.trim()) parts.push((page ? "[" + label + "p. " + page + "]" : "[选文]") + "\n" + text);
				if (note) parts.push("[" + label + "第 " + page + " 页批注，仅供参考，不作为论文原文引用]\n" + note.trim());
			}
		}
		// Match within a single retrieved page, without retaining the full text in chat storage.
		function checkQuotes(answer) {
			let missed = 0;
			for (const [, ordinal, number, text] of answer.matchAll(/\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\](?:⟦([^⟧\n]{1,500})⟧)?/gi)) {
				const index = Number(ordinal || 1) - 1;
				const page = Number(number);
				const chunk = evidence[index]?.find(c => c.page === page);
				const compact = value => value.replace(/\s+/g, " ").trim();
				if (!chunk?.text.trim() || (!ordinal && sources.length > 1) || (text && (!compact(text)
					|| !compact(chunk.text).includes(compact(text)) || !compact(chunk.original).includes(compact(text))))) {
					missed++;
					continue;
				}
				if (text) (sources[index].quotes ||= []).push({ page, text });
			}
			if (missed) warnings.push(missed + " 处引文未在本轮对应页资料中匹配，请打开原文核对");
		}
		return { paper: parts.join("\n\n"), sources, warnings, unavailable, checkQuotes };
	}

	return { attachment, lookup, collections, search, resolve, context };
})();
