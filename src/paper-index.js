/* exported PaperIndex */
/* global Zotero */

var PaperIndex = (() => {
	const loading = new Map();

	function terms(text) {
		const words = new Set();
		for (const [word] of text.normalize("NFKC").toLowerCase().matchAll(/\p{Script=Han}+|[\p{Script=Latin}\p{Script=Greek}\p{N}]+/gu)) {
			if (!/\p{Script=Han}/u.test(word) || word.length === 1) words.add(word);
			else {
				for (let i = 1; i < word.length; i++) words.add(word.slice(i - 1, i + 1));
			}
		}
		return words;
	}

	async function extract(id) {
		const { text, totalPages } = await Zotero.PDFWorker.getFullText(id, null);
		if (!text.trim()) return Array(totalPages).fill("");
		let pages = text.split("\f");
		if (pages.length !== totalPages) {
			// PDFWorker trims outer form feeds. Mirroring makes the missing leading
			// and trailing blanks equal, so even blank cover pages keep their number.
			const order = Array.from({ length: totalPages }, (_, i) => i);
			const mirror = await Zotero.PDFWorker.getFullText(id, order.concat([...order].reverse()));
			const parts = mirror.text.split("\f");
			if (mirror.extractedPages !== totalPages * 2 || parts.length % 2 || parts.length > totalPages * 2) {
				throw new Error("无法确认 PDF 页码，请检查附件或更新 Zotero。");
			}
			pages = Array(totalPages - parts.length / 2).fill("").concat(parts.slice(0, parts.length / 2));
		}
		return pages.map(page => page.trim());
	}

	async function load(attachment) {
		const { PathUtils, IOUtils } = Zotero.getMainWindow();
		const folder = PathUtils.join(PathUtils.profileDir, "citation-graph-index");
		const path = PathUtils.join(folder, attachment.libraryID + "-" + attachment.key + ".json");
		const hash = await attachment.attachmentHash;
		if (!hash) throw new Error("请先将 PDF 附件下载到本地。");
		if (await IOUtils.exists(path)) {
			try {
				const cached = await IOUtils.readJSON(path);
				if (cached?.hash === hash && Array.isArray(cached.pages) && cached.pages.length
					&& cached.pages.every(page => typeof page === "string") && cached.postings) return cached;
			}
			catch (error) {
				Zotero.debug("Citation Graph: rebuilding unreadable PDF index: " + error.name);
			}
		}
		const pages = await extract(attachment.id);
		if (hash !== await attachment.attachmentHash) throw new Error("索引期间 PDF 已更改，请重试。");
		const index = { hash, ...build(pages) };
		if (!pages.some(Boolean)) return index;
		await IOUtils.makeDirectory(folder, { ignoreExisting: true });
		await IOUtils.writeJSON(path, index, { tmpPath: path + ".tmp" });
		return index;
	}

	function indexFor(attachment) {
		if (!loading.has(attachment.id)) {
			loading.set(attachment.id, load(attachment).finally(() => loading.delete(attachment.id)));
		}
		return loading.get(attachment.id);
	}

	function build(pages) {
		const postings = Object.create(null);
		pages.forEach((page, i) => {
			for (const term of terms(page)) (postings[term] ??= []).push(i);
		});
		return { pages, postings };
	}

	function rank({ pages, postings }, question, imagePages = []) {
		const scores = pages.map(() => 0);
		for (const term of terms(question)) {
			if (!Object.hasOwn(postings, term)) continue;
			const hits = postings[term];
			for (const i of hits) scores[i] += Math.log(1 + pages.length / hits.length);
		}
		for (const page of imagePages) {
			if (page && page <= pages.length) scores[page - 1] = Number.MAX_SAFE_INTEGER;
		}
		return pages.map((_, i) => i).filter(i => pages[i]).sort((a, b) => scores[b] - scores[a]);
	}

	function excerpt(text, query, limit) {
		if (text.length <= limit) return text;
		const wanted = terms(query);
		let best = -1, offset = 0;
		for (let i = 0; i < text.length; i += Math.max(1, Math.floor(limit / 2))) {
			let score = 0;
			for (const word of terms(text.slice(i, i + limit))) if (wanted.has(word)) score++;
			if (score > best) {
				best = score;
				offset = i;
			}
		}
		return text.slice(offset, offset + limit);
	}

	return {
		indexFor, build, rank, excerpt,

		async pageCount(attachment) {
			return (await indexFor(attachment)).pages.length;
		},

		async context(attachment, question, full, imagePages = []) {
			const index = await indexFor(attachment);
			const selected = rank(index, question, imagePages);
			if (!selected.length && !imagePages.length) throw new Error("PDF 没有可提取的文字，请先进行 OCR。");
			if (!full) selected.splice(6);
			return selected.sort((a, b) => a - b).map(i => "[p. " + (i + 1) + "]\n" + index.pages[i]).join("\n\n");
		}
	};
})();
