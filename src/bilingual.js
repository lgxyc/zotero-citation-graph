/* exported BilingualReader */
/* global Notices, Zotero, BilingualView, BilingualTranslation, BilingualLayout, Components, BilingualExport, CodexClient, ReaderMarks, ChatNotes */

var BilingualReader = (() => {
	const panels = new Map();
	const selections = new Map();
	const glossaryKey = "citationgraph.glossary";
	const languageKey = "citationgraph.translationLanguage";
	const languages = ["简体中文", "繁體中文", "English", "日本語", "한국어", "Français", "Deutsch", "Español"];

	function preferredLanguage() {
		const preferred = Zotero.Prefs.get(languageKey);
		return languages.includes(preferred) ? preferred : languages[0];
	}

	function mark(state, pdf) {
		const spans = [];
		for (const note of pdf.getAnnotations()) {
			if (note.deleted || !["highlight", "underline"].includes(note.annotationType)) continue;
			let position;
			try { position = JSON.parse(note.annotationPosition); }
			catch { continue; }
			const rects = position?.pageIndex === state.index ? position.rects
				: position?.pageIndex === state.index - 1 && position.nextPageRects;
			if (!Array.isArray(rects) || !/^#[a-f\d]{6}$/i.test(note.annotationColor)) continue;
			for (const rect of rects) {
				if (Array.isArray(rect) && rect.length === 4) spans.push({ rect, color: note.annotationColor });
			}
		}
		for (const part of state.paragraphs) {
			const colors = new Set();
			for (const { rect: [left, bottom, right, top], color } of spans) {
				if (part.points.some(([x, y]) => x >= left && x <= right && y >= bottom && y <= top)) colors.add(color);
			}
			part.colors = [...colors];
		}
	}

	// PDF.js viewport transforms include page rotation, cropping and zoom.
	function ranges(page, viewport) {
		if (!viewport?.height || !viewport.convertToViewportPoint) return [];
		return page.paragraphs.map(({ points }, index) => {
			if (!points.length) return null;
			const y = point => viewport.convertToViewportPoint(...point)[1] / viewport.height;
			const start = y(points[0]), end = y(points.at(-1));
			return { index, start: Math.min(start, end), end: Math.max(start, end) };
		});
	}

	function anchorAt(positions, progress) {
		let nearest = null, distance = Infinity;
		for (const pos of positions) {
			if (!pos) continue;
			const delta = Math.max(pos.start - progress, progress - pos.end, 0);
			if (delta >= distance) continue;
			distance = delta;
			const span = pos.end - pos.start;
			nearest = { index: pos.index, progress: span ? Math.min(1, Math.max(0, (progress - pos.start) / span)) : 0.5 };
		}
		return distance < .045 ? nearest : null;
	}

	function mount(doc, pdf, view, button, manual) {
		const win = doc.defaultView;
		const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
		const container = doc.createElement("div");
		container.id = "citation-graph-bilingual";
		const state = {
			manual: manual ? new Set([viewer.currentPageNumber - 1]) : null,
			language: preferredLanguage(),
			glossary: Zotero.Prefs.get(glossaryKey) || "", pages: [], pageIndex: -1, progress: 0
		};
		let disposed = false, frame, task, translationScroll;
		let highlights = [];
		function clearPreview() {
			for (const node of highlights) node.remove();
			highlights = [];
		}
		const panel = BilingualView.mount(container, {
			preview(pageIndex, index) {
				clearPreview();
				const points = task?.pages[pageIndex]?.paragraphs[index]?.points;
				if (!points?.length) return;
				const page = viewer.getPageView(pageIndex);
				const lines = [];
				for (const [x, y] of points) {
					const rect = lines.at(-1);
					if (!rect || Math.abs(y - rect[1] - 5) > 4 || x - rect[2] > 24) lines.push([x - 3, y - 5, x + 3, y + 5]);
					else { rect[0] = Math.min(rect[0], x - 3); rect[2] = Math.max(rect[2], x + 3); }
				}
				highlights = lines.map(rect => ReaderMarks.band(page, rect, "#5898ff40"));
			},
			languages,
			async exportPDF(bilingual) {
				if (!task || task.pages.some(page => page.busy)) return "请等待翻译完成。";
				const pages = task.pages.filter(page => !page.deferred);
				const missing = pages.filter(page => !page.paragraphs.length).length;
				if (missing === pages.length) return "暂无可导出的译文。";
				if (missing && !win.confirm("有 " + missing + " 页没有译文，将在导出文件中标明。继续导出？")) return "";
				return BilingualExport.save(pdf, pages, bilingual);
			},
			setLanguage(value) {
				if (!languages.includes(value)) return false;
				if (value === state.language) return true;
				try { Zotero.Prefs.set(languageKey, value); }
				catch { return false; }
				state.language = value;
				reset();
				return true;
			},
			saveGlossary(value) {
				if (typeof value !== "string" || value.length > 2000) return false;
				try { Zotero.Prefs.set(glossaryKey, value.trim()); }
				catch { return false; }
				return true;
			},
			translateAll() {
				state.manual = null;
				task.retry(undefined, true);
				sync();
			},
			retry(index) {
				state.manual?.add(index);
				task.retry(index, true);
				sync();
			},
			retryFailed() {
				task.retry();
				sync();
			},
			scroll(index, progress, anchor) {
				if (!state.pages.some(p => p.index === index) || !Number.isFinite(progress)) return;
				const source = viewer.getPageView(index);
				const box = source.div.getBoundingClientRect();
				const bounds = viewer.container.getBoundingClientRect();
				const range = anchor && ranges(task.pages[index], source.viewport)[anchor.index];
				if (range) progress = range.start + (range.end - range.start) * anchor.progress;
				viewer.container.scrollTop += box.top + box.height * Math.max(0, Math.min(1, progress))
					- bounds.top - bounds.height / 2;
				translationScroll = viewer.container.scrollTop;
			},
			locate(pageIndex, index) {
				const point = state.pages.find(p => p.index === pageIndex)?.paragraphs[index]?.points[0];
				if (!point) { viewer.currentPageNumber = pageIndex + 1; return; }
				const [x, y] = point;
				const { position, options } = Components.utils.cloneInto({
					position: { pageIndex, rects: [[x, y, x + 1, y + 1]] },
					options: { block: "center", behavior: "instant" }
				}, win);
				view.navigateToPosition(position, options);
			}
		});

		function reset() {
			clearPreview();
			task?.close();
			task = null;
			translationScroll = undefined;
			state.pages = [];
			sync();
		}

		function sync() {
			if (disposed || frame) return;
			frame = win.requestAnimationFrame(() => {
				frame = 0;
				const bounds = viewer.container.getBoundingClientRect();
				const center = bounds.top + bounds.height / 2;
				let index = viewer.currentPageNumber - 1;
				if (index < 0 || !viewer.pagesCount || !bounds.height) return;
				const box = i => viewer.getPageView(i).div.getBoundingClientRect();
				// PDF.js can keep the first visible page selected across a page boundary.
				while (index + 1 < viewer.pagesCount && box(index).bottom < center) index++;
				while (index > 0 && box(index).top > center) index--;
				const rect = box(index);
				if (!rect.height) return;
				state.pageHeight = Math.min(rect.height, bounds.height * 1.4);
				state.pageIndex = index;
				state.progress = Math.max(0, Math.min(1, (center - rect.top) / rect.height));
				if (!task) {
					state.total = viewer.pagesCount;
					task = BilingualTranslation.start({ pdf, view, viewer, state, update(i) {
						if (task.pages[i].paragraphs.length) mark(task.pages[i], pdf);
						sync();
					} });
				}
				const pages = task.pages;
				state.pages = pages.slice(Math.max(0, index - 1), index + 2);
				state.failed = pages.filter(p => p.error).length;
				state.completed = pages.filter(p => !p.busy && p.paragraphs.length).length;
				state.followTranslation = translationScroll !== undefined && translationScroll === viewer.container.scrollTop;
				if (!state.followTranslation) translationScroll = undefined;
				state.edge = Math.abs(rect.top - bounds.top) <= 3 || (index === 0 && rect.top > bounds.top) ? "start"
					: Math.abs(rect.bottom - bounds.bottom) <= 3 || (index === viewer.pagesCount - 1 && rect.bottom < bounds.bottom) ? "end" : null;
				state.anchor = state.edge ? null : anchorAt(ranges(pages[index], viewer.getPageView(index).viewport), state.progress);
				panel.render(state);
			});
		}

		function close() {
			if (disposed) return;
			disposed = true;
			clearPreview();
			task?.close();
			button.setAttribute("aria-pressed", "false");
			win.cancelAnimationFrame(frame);
			win.removeEventListener("pagehide", close);
			viewer.container.removeEventListener("scroll", sync);
			view._iframeWindow.removeEventListener("resize", sync);
			Zotero.Notifier.unregisterObserver(observer);
			Zotero.Prefs.unregisterObserver(prefObserver);
			panel.dispose();
			disposeLayout();
			panels.delete(doc);
		}
		const disposeLayout = BilingualLayout.mount({ doc, container, viewer, sync });
		const observer = Zotero.Notifier.registerObserver({
			notify(action, type, ids) {
				if (ids.includes(pdf.id) && pdf.deleted) return close();
				if (action !== "delete" && !ids.some(id => Zotero.Items.get(id)?.parentID === pdf.id)) return;
				if (!task) return;
				task.pages.forEach((page, index) => {
					if (!page.paragraphs.length) return;
					mark(page, pdf);
					task.pages[index] = { ...page };
				});
				sync();
			}
		}, ["item"], "citationGraphBilingual");
		const prefObserver = Zotero.Prefs.registerObserver(glossaryKey, () => {
			state.glossary = Zotero.Prefs.get(glossaryKey) || "";
			reset();
		});
		panels.set(doc, { close, lookup(text, language, glossary) {
			if (state.language !== language || state.glossary !== glossary) return;
			for (const page of task?.pages || []) {
				if (page.busy) continue;
				const part = page.paragraphs.find(p => p.text === text);
				if (part) return part.translation;
			}
		} });
		win.addEventListener("pagehide", close);
		viewer.container.addEventListener("scroll", sync);
		view._iframeWindow.addEventListener("resize", sync);
		button.setAttribute("aria-pressed", "true");
		sync();
	}

	function toolbar({ doc, reader, append }) {
		const pdf = reader.itemID && Zotero.Items.get(reader.itemID);
		if (!pdf || pdf.deleted || !pdf.isPDFAttachment()) return;
		const button = doc.createElement("button");
		button.className = "citation-graph-bilingual";
		button.type = "button";
		button.title = "双语阅读 · 将全文文字和术语表发送给 Codex，按住 Shift 点击仅翻译当前页";
		button.setAttribute("aria-label", "双语阅读");
		button.setAttribute("aria-pressed", "false");
		button.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:4px;border-radius:5px;cursor:pointer";
		const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("width", "19");
		svg.setAttribute("height", "19");
		svg.setAttribute("aria-hidden", "true");
		const path = doc.createElementNS(svg.namespaceURI, "path");
		path.setAttribute("d", "M2 5h12M8 2v3m3 0c-1 5-4 9-9 12M5 8c1 3 3 5 6 7m1 6 5-12 5 12m-8-4h6");
		path.setAttribute("stroke", "currentColor");
		path.setAttribute("stroke-width", "1.8");
		path.setAttribute("stroke-linecap", "round");
		path.setAttribute("fill", "none");
		svg.append(path);
		button.append(svg);
		button.addEventListener("click", async event => {
			if (panels.has(doc)) return panels.get(doc).close();
			try {
				const view = reader._internalReader._primaryView;
				await view.initializedPromise;
				if (!panels.has(doc) && button.isConnected && !pdf.deleted) mount(doc, pdf, view, button, !!event?.shiftKey);
			}
			catch (error) {
				Zotero.logError(error);
				Notices.show(doc.defaultView, "当前阅读器无法打开双语阅读，请重新打开 PDF。");
			}
		});
		append(button);
	}
	const terms = new Map([
		["ablation", "消融实验，用于检验移除某个组件对结果的影响。"],
		["ablation study", "消融实验，通过移除或替换组件来评估各部分的贡献。"],
		["baseline", "基线，用于比较新方法表现的参照方法或结果。"],
		["benchmark", "基准测试，通常包含统一的数据、任务与评价标准。"],
		["bias", "偏差，估计量的期望与目标值之差。也可指模型中的偏置项。"],
		["confidence interval", "置信区间，按给定置信水平构造的区间估计。"],
		["convergence", "收敛，序列或迭代结果逐渐趋近某个极限。"],
		["dataset", "数据集，一组供分析、训练或评估使用的数据。"],
		["embedding", "嵌入，将对象表示为向量空间中的点。"],
		["epoch", "训练轮次，通常指遍历一遍训练集。"],
		["federated learning", "联邦学习，多方保留本地训练数据，协同训练模型。"],
		["gradient", "梯度，由函数对各变量的偏导数组成的向量。"],
		["inference", "推断。在机器学习中也指用训练好的模型进行预测。"],
		["latency", "延迟，从发出请求到收到响应的时间。"],
		["loss", "损失，衡量预测与目标之间差异的量。"],
		["overfitting", "过拟合，模型过度适应训练样本，泛化能力下降。"],
		["precision", "查准率，预测为正的样本中实际为正的比例。也可指精度。"],
		["recall", "召回率，所有实际为正的样本中被正确识别的比例。"],
		["robustness", "鲁棒性，系统在扰动或条件变化下维持性能的能力。"],
		["throughput", "吞吐量，单位时间内完成的工作量。"],
		["variance", "方差，随机变量与其期望之差的平方的期望。"]
	]);

	function definition(text, language, glossary) {
		const key = text.normalize("NFKC").trim().toLowerCase();
		for (const line of glossary.split(/\r?\n/)) {
			const parts = line.match(/^(.+?)\s*=\s*(.+)$/);
			if (parts && parts[1].trim().normalize("NFKC").toLowerCase() === key && parts[2].trim()) {
				return [parts[2].trim(), "本机术语表"];
			}
		}
		if (language === "简体中文" && terms.has(key)) return [terms.get(key), "本地科研词典"];
	}

	function selection(doc, pdf, text, append, position, reader) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "toolbar-button wide-button";
		button.style.width = "100%";
		button.setAttribute("data-tabstop", "1");
		button.textContent = "翻译选区";
		button.title = "优先查本机术语表、科研词典与已打开的译文，未命中时将选区和术语表发送给 Codex";
		button.addEventListener("click", () => {
			if (pdf.deleted) return;
			selections.get(doc)?.();
			const win = doc.defaultView;
			let client;
			const pin = position?.rects?.length ? (language, translation) => ReaderMarks.save(pdf, {
				type: "固定译文", page: position.pageIndex + 1, text, language, translation,
				rects: Array.from(position.rects, rect => Array.from(rect)),
				nextPageRects: position.nextPageRects && Array.from(position.nextPageRects, rect => Array.from(rect))
			}) : null;
			const popup = BilingualView.selection(doc, text, languages, preferredLanguage(), translate, close, pin,
				Number.isSafeInteger(position?.pageIndex) && position.pageIndex >= 0
					? translation => ChatNotes.excerpts(reader?._window || Zotero.getMainWindow(), pdf, [{ page: position.pageIndex + 1, text, translation }])
					: null);
			function close() {
				client?.close();
				client = null;
				popup.remove();
				win.removeEventListener("pagehide", close);
				selections.delete(doc);
			}
			async function translate(language, online = false) {
				if (!languages.includes(language)) return;
				client?.close();
				client = null;
				if (text.length > 12000) return popup.show("选区过长，请选择不超过 12000 个字符。", true);
				const glossary = Zotero.Prefs.get(glossaryKey) || "";
				if (!online) {
					const local = definition(text, language, glossary);
					if (local) return popup.show(local[0], false, false, local[1]);
					const cached = panels.get(doc)?.lookup(text, language, glossary);
					if (cached) return popup.show(cached, false, false, "本页译文");
				}
				popup.show("正在翻译…", false, true);
				const request = new CodexClient();
				client = request;
				try {
					const [line] = await BilingualTranslation.request(request, language, glossary, [text]);
					if (!line.trim()) throw new SyntaxError();
					if (client === request) popup.show(line);
				}
				catch {
					if (client === request) popup.show("未能翻译，请检查 Codex 登录状态和网络后重试。", true);
				}
				finally { request.close(); }
			}
			selections.set(doc, close);
			win.addEventListener("pagehide", close);
			translate(preferredLanguage());
		});
		append(button);
	}

	return { toolbar, selection, shutdown() {
		for (const { close } of panels.values()) close();
		for (const close of selections.values()) close();
	} };
})();
