/* exported PaperIndex */
/* global Zotero, Components */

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
					&& cached.pages.every(page => typeof page === "string")) return cached;
			}
			catch (error) {
				Zotero.debug("Citation Graph: rebuilding unreadable PDF index: " + error.name);
			}
		}
		const pages = await extract(attachment.id);
		if (hash !== await attachment.attachmentHash) throw new Error("索引期间 PDF 已更改，请重试。");
		const index = { hash, pages };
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

	async function renderPage(view, pdf, number) {
		const page = await pdf.getPage(number);
		const options = Components.utils.cloneInto({ scale: 1 }, view);
		const { width, height } = page.getViewport(options);
		options.scale = 2048 / Math.max(width, height);
		const viewport = page.getViewport(options);
		const canvas = view.document.createElement("canvas");
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		const params = Components.utils.cloneInto({}, view);
		params.canvasContext = canvas.getContext("2d");
		params.viewport = viewport;
		await page.render(params).promise;
		return canvas.toDataURL("image/jpeg", 0.92);
	}

	async function pageImage(attachment, number, win = Zotero.getMainWindow()) {
		if (!Number.isSafeInteger(number) || number < 1) throw Error("无效的 PDF 页码");
		const reader = win.Zotero_Tabs && Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
		const view = reader?.itemID === attachment.id && reader._internalReader?._lastView?._iframeWindow;
		const pdf = view?.PDFViewerApplication?.pdfDocument;
		if (pdf) return renderPage(view, pdf, number);

		// Keep other attachments in a disposable content process context. Never put their paths in a URL.
		const frame = win.document.createXULElement("browser");
		frame.hidden = true;
		frame.setAttribute("type", "content");
		const url = "resource://zotero/reader/pdf/web/viewer.html?file=";
		frame.setAttribute("src", url);
		let timer;
		async function openPage() {
			await new Promise(resolve => {
				frame.addEventListener("load", event => {
					if (event.target === frame.contentDocument && event.target.documentURI === url) resolve();
				}, true);
				win.document.documentElement.append(frame);
			});
			const viewer = frame.contentWindow.wrappedJSObject;
			const bytes = await Zotero.getMainWindow().IOUtils.read(await attachment.getFilePathAsync());
			const settings = Components.utils.cloneInto({
				data: bytes, isEvalSupported: false,
				cMapUrl: "./cmaps/", cMapPacked: true, standardFontDataUrl: "./standard_fonts/", wasmUrl: "./wasm/"
			}, viewer);
			viewer.pdfjsLib.GlobalWorkerOptions.workerSrc = "../build/pdf.worker.mjs";
			const task = viewer.pdfjsLib.getDocument(settings);
			return renderPage(viewer, await task.promise, number);
		}
		try {
			return await Promise.race([openPage(), new Promise((_, reject) => {
				timer = win.setTimeout(() => reject(Error("PDF 页图加载超时")), 30000);
			})]);
		}
		finally {
			win.clearTimeout(timer);
			frame.remove();
		}
	}

	function excerpt(text, wanted, limit) {
		if (text.length <= limit) return text;
		if (!wanted.size) return text.slice(0, limit);
		let best = -1, offset = 0;
		for (let i = 0; i < text.length; i += Math.max(1, Math.floor(limit / 2))) {
			let score = 0;
			for (const word of terms(text.slice(i, i + limit))) if (wanted.has(word)) score++;
			if (score > best) {
				best = score;
				offset = i;
				if (score === wanted.size) break;
			}
		}
		return text.slice(offset, offset + limit);
	}

	return {
		indexFor, terms, excerpt, pageImage,

		async pageCount(attachment) {
			return (await indexFor(attachment)).pages.length;
		}
	};
})();
