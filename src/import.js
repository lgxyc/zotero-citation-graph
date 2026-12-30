/* exported PaperImport */
/* global Notices, Zotero */
"use strict";

var PaperImport = (() => {
	const windows = new WeakMap();
	const fields = ["title", "date", "abstractNote", "publicationTitle", "volume", "issue", "pages", "publisher", "language", "ISSN", "url"];
	const arxiv = /(?:^|arxiv\s*:\s*|arxiv\.org\/(?:abs|pdf|html)\/|10\.48550\/arxiv\.)([a-z.-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?(?:$|[?#)\],.\s])/i;

	function parse(text, titles) {
		const inputs = new Map();
		if (text.length > 100000) throw Error("请拆分文本，每批最多 100000 个字符");
		for (const line of text.split(/\r?\n/)) {
			let found = false;
			for (let token of line.split(/[\s，。；、]+|[,;](?=(?:10\.|arxiv:|https?:))/i)) {
				token = token.replace(/^[（<【]+|[>】;）]+$/g, "").replace(/^\((.+)\)$/, "$1");
				const url = token.match(/https?:\/\/[^\s]+/i)?.[0]?.replace(/[.,]+$/, "");
				const id = (url || token).match(arxiv)?.[1];
				const doi = Zotero.Utilities.cleanDOI(url ? url.split(/[?#]/)[0] : token);
				const input = id ? { arXiv: id } : /^10\.\d{4,9}\/./.test(doi) ? { DOI: doi } : url ? { url } : null;
				if (!input) continue;
				if (url) {
					let parsed;
					try { parsed = new (Zotero.getMainWindow().URL)(url); }
					catch { throw Error("网址无效，请检查输入"); }
					if (parsed.username || parsed.password) throw Error("请移除网址中的登录信息");
				}
				found = true;
				inputs.set(input.url || JSON.stringify(input).toLowerCase(), input);
			}
			if (!found && titles && line.trim()) {
				if (line.length > 500) throw Error("请将题名独立成行，每行最多 500 个字符");
				inputs.set("title:" + line.trim().toLowerCase(), { title: line.trim() });
			}
		}
		if (inputs.size > 100) throw Error("每批最多查询 100 条，请拆分后重试");
		return [...inputs.values()];
	}

	async function lookup(input) {
		if (input.url) return [{ itemType: "webpage", title: input.url, url: input.url }];
		if (input.title) {
			const endpoint = "https://api.crossref.org/works?rows=3&query.title=";
			const result = await Zotero.HTTP.request("GET", endpoint + encodeURIComponent(input.title), {
				responseType: "json", timeout: 30000, errorDelayMax: 0
			});
			return result.response.message.items.filter(work => ["journal-article", "proceedings-article"].includes(work.type) && work.DOI && work.title?.[0]).map(work => ({
				itemType: work.type === "proceedings-article" ? "conferencePaper" : "journalArticle",
				title: work.title[0], DOI: work.DOI, url: "https://doi.org/" + work.DOI,
				date: work.published?.["date-parts"]?.[0]?.join("-") || "",
				creators: (work.author || []).map(a => a.name ? { name: a.name, creatorType: "author" }
					: { firstName: a.given || "", lastName: a.family || "", creatorType: "author" }),
				[work.type === "proceedings-article" ? "proceedingsTitle" : "publicationTitle"]: work["container-title"]?.[0] || "",
				volume: work.volume || "", issue: work.issue || "", pages: work.page || ""
			}));
		}
		const search = new Zotero.Translate.Search();
		search.setIdentifier(input);
		search.setTranslator(await search.getTranslators());
		const items = await search.translate({ libraryID: false, saveAttachments: false });
		return items.filter(item => item.title).map(item => {
			const data = Object.fromEntries(Object.entries(item).filter(([field]) =>
				field === "itemType" || field === "creators" || Zotero.ItemFields.getID(field)));
			if (input.DOI && data.DOI?.toLowerCase() !== input.DOI.toLowerCase()) throw Error("返回的 DOI 不一致");
			if (input.arXiv && !data.url) data.url = "https://arxiv.org/abs/" + input.arXiv;
			return data;
		});
	}

	function identities({ DOI, url, extra }) {
		const id = [url, extra, DOI].map(value => value?.match(arxiv)?.[1]).find(Boolean);
		return [DOI && "doi:" + DOI.toLowerCase().trim(), id && "arxiv:" + id.toLowerCase(), url && "url:" + url].filter(Boolean);
	}

	function titleKey(title) {
		return title?.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
	}

	async function index(libraryID) {
		const keys = new Map(), titles = new Set();
		function add(data, item) {
			for (const key of identities(data)) keys.set(key, keys.has(key) ? false : item);
			const title = titleKey(data.title);
			if (title) titles.add(title);
		}
		for (const item of await Zotero.Items.getAll(libraryID, true)) {
			if (!item.isRegularItem()) continue;
			add({ DOI: item.getField("DOI"), url: item.getField("url"), title: item.getField("title"), extra: item.getField("extra") }, item);
		}
		return { keys, titles, add };
	}

	function plan(db, data) {
		const matches = new Set(identities(data).filter(k => db.keys.has(k)).map(k => db.keys.get(k)));
		if (!matches.size) return { action: db.titles.has(titleKey(data.title)) ? "同名，另行新增" : "新增" };
		const [item] = matches;
		if (!item || matches.size > 1 || !data.DOI || data.DOI.toLowerCase() !== item.getField("DOI").toLowerCase()) {
			return { action: "重复，跳过", skip: true };
		}
		const fill = fields.filter(field => data[field] && !item.getField(field)
			&& Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID(field), item.itemTypeID));
		if (data.creators?.length && !item.numCreators() && item.itemTypeID === Zotero.ItemTypes.getID(data.itemType)) fill.push("creators");
		if (!fill.length) return { action: "已在库中", skip: true };
		return { action: "补全空字段", id: item.id, fill };
	}

	function destination({ libraryID, collectionID }) {
		const library = Zotero.Libraries.get(libraryID);
		const collection = collectionID && Zotero.Collections.get(collectionID);
		if (!library?.editable || (collectionID && (!collection || collection.deleted || collection.libraryID !== libraryID))) {
			throw Error("目标文库只读或分类已失效，请重新打开导入窗口");
		}
		return [library.name, collection?.name].filter(Boolean).join(" / ");
	}

	async function save(target, rows) {
		if (!rows.length) throw Error("请先勾选要保存的题录");
		const saved = [];
		await Zotero.DB.executeTransaction(async () => {
			const db = await index(target.libraryID);
			destination(target);
			const selected = new Set();
			for (const { data, preview } of rows) {
				const current = plan(db, data);
				if (current.skip || current.id !== preview.id || current.fill?.join() !== preview.fill?.join()
					|| (preview.action === "新增" && current.action !== "新增")
					|| identities(data).some(key => selected.has(key))) throw Error("所选题录重复或文库已变化，请重新预览");
				for (const key of identities(data)) selected.add(key);
			}
			for (const { data, preview } of rows) {
				if (preview.id) {
					const item = Zotero.Items.get(preview.id);
					for (const field of preview.fill) {
						if (field === "creators") {
							if (!item.numCreators()) item.setCreators(data.creators);
						}
						else if (!item.getField(field)) item.setField(field, data[field]);
					}
					await item.save();
					saved.push(item);
				}
				else {
					const item = new Zotero.Item(data.itemType);
					item.libraryID = target.libraryID;
					item.fromJSON(data);
					if (target.collectionID) item.setCollections([target.collectionID]);
					await item.save();
					saved.push(item);
				}
			}
		});
		return saved;
	}

	function discoveryData(row) {
		const id = row.identifier?.match(arxiv)?.[1];
		const data = {
			itemType: id ? "preprint" : row.itemType || "document",
			title: row.title, date: row.date || "", abstractNote: row.abstract || "",
			url: id ? "https://arxiv.org/abs/" + id : row.url,
			creators: (row.authors || []).map(name => ({ name, creatorType: "author" }))
		};
		if (id) data.repository = "arXiv";
		if (row.identifier?.startsWith("10.")) data.DOI = row.identifier;
		if (row.venue && data.itemType === "journalArticle") data.publicationTitle = row.venue;
		return data;
	}

	function dialog(win, child, target, text, selection, candidates) {
		const doc = child.document;
		doc.title = "智能批量导入";
		const element = (parent, tag, label, attrs = {}) => {
			const node = doc.createElement(tag);
			node.textContent = label || "";
			for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
			parent.append(node);
			return node;
		};
		element(doc.head, "style", `
			:root { color-scheme:light dark; font:menu; }
			[hidden] { display:none !important; }
			body { margin:0 auto; padding:20px; max-width:840px; display:flex; flex-direction:column;
				box-sizing:border-box; height:100vh; gap:12px; font-size:14px; line-height:1.45; }
			h1 { margin:0; font-size:18px; }
			textarea, input, button { font:inherit; }
			textarea, input[type=text] { padding:8px; border-radius:5px; box-sizing:border-box; width:100%; }
			textarea { min-height:84px; resize:vertical; }
			button { padding:5px 12px; border-radius:6px; }
			button:not(:disabled) { cursor:pointer; }
			button.primary:enabled { background:#1865ba; border:1px solid #1865ba; color:white; }
			section { flex:1; overflow:auto; min-height:92px; }
			article { padding:10px 2px; border-bottom:1px solid color-mix(in srgb,CanvasText 18%,transparent); }
			article label { display:flex; gap:7px; align-items:baseline; font-weight:600; }
			small { display:block; font-size:13px; opacity:.8; }
			small, h1, article { overflow-wrap:anywhere; }
			footer { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
			output { flex:1; }
			@media(max-height:460px) { body {height:auto;} }
		`);
		const body = doc.body;
		element(body, "h1", "导入至 " + destination(target));
		const input = element(body, "textarea", "", { rows: 5, "aria-label": "待导入文献", placeholder: "粘贴含 DOI、arXiv 编号或网址的文本，题名请单独成行" });
		input.value = text;
		const label = element(body, "label");
		const titles = element(label, "input", "", { type: "checkbox" });
		label.append(" 将没有编号或网址的整行作为题名发送给 Crossref 查询");
		element(body, "small", "预览时 Zotero 联网查询编号。普通网址仅保存为网页，可修改题名。每批最多 100 条，仅导入题录。");
		const controls = element(body, "footer");
		const preview = element(controls, "button", "查询并预览");
		const append = element(controls, "button", `加入所选文献的 DOI（${selection.length}）`);
		append.hidden = !selection.length;
		append.onclick = () => {
			input.value = [input.value, ...selection].filter(Boolean).join("\n");
			reset();
			input.focus();
		};
		const results = element(body, "section", "", { "aria-label": "题录预览" });
		const footer = element(body, "footer");
		const status = element(footer, "output", "", { role: "status" });
		let saved = [];
		const follow = element(body, "footer");
		follow.hidden = true;
		const find = element(follow, "button", "查找可用全文");
		const read = element(follow, "button", "继续精读");
		element(follow, "small", "仅处理刚保存的题录。查找全文将由 Zotero 联网查询并下载缺少的 PDF。");
		for (const button of [find, read]) {
			button.onclick = async () => {
				busy(true);
				try {
					if (button === find) {
						const started = await Zotero.CitationGraph.findImportedFiles(saved);
						status.textContent = started ? "已发起查找，下载完成后可继续精读。" : "没有符合查找条件的题录。请核对 DOI、网址和已有附件。";
					}
					else {
						const opened = await Zotero.CitationGraph.readImported(win, saved);
						if (opened) child.close();
						else if (opened === false) status.textContent = "尚无可用的本地 PDF，请查找全文或添加附件后重试。";
					}
				}
				catch (error) { status.textContent = error.message; }
				finally { busy(false); submit.disabled = !selected().length; }
			};
		}
		const cancel = element(footer, "button", "关闭");
		const submit = element(footer, "button", "确认保存", { class: "primary" });
		submit.disabled = true;
		cancel.onclick = () => child.close();
		let rows = [];
		let failed = [];
		const reset = () => {
			rows = [];
			failed = [];
			results.replaceChildren();
			submit.disabled = true;
			status.textContent = "";
		};
		input.oninput = titles.onchange = reset;
		const selected = () => rows.filter(row => row.box.checked && !row.box.disabled);
		const update = () => {
			const count = selected().length;
			status.textContent = `已选 ${count} 条，共 ${rows.length} 条候选` + (failed.length ? `，${failed.length} 条未取得题录` : "");
			submit.disabled = !count;
		};
		function render(data, query, db) {
			const action = plan(db, data);
			const row = element(results, "article");
			const label = element(row, "label");
			const box = element(label, "input", "", { type: "checkbox" });
			box.disabled = !!action.skip;
			box.checked = action.action === "新增" && !query.title && !query.url;
			box.onchange = update;
			label.append(`【${action.action}】${data.title}`);
			const authors = data.creators?.map(a => a.name || [a.firstName, a.lastName].filter(Boolean).join(" ")).join(", ");
			element(row, "small", [authors, data.date, data.publicationTitle || data.proceedingsTitle, data.DOI || data.url].filter(Boolean).join(" · "));
			if (action.fill) {
				element(row, "small", "库中题名 · " + Zotero.Items.get(action.id).getField("title"));
				const details = element(row, "details");
				element(details, "summary", "查看拟补全字段");
				for (const key of action.fill) element(details, "small", key + " · " + (key === "creators" ? authors : data[key]));
			}
			if (query.url && !action.skip) {
				const title = element(row, "input", "", { type: "text", value: data.title, "aria-label": "网页题名" });
				title.oninput = () => {
					data.title = title.value.trim() || data.url;
					action.action = db.titles.has(titleKey(data.title)) && data.title !== data.url ? "同名，另行新增" : "新增";
					label.lastChild.textContent = `【${action.action}】${data.title}`;
				};
			}
			rows.push({ data, box, preview: action });
			db.add(data, false);
		}
		function busy(value) {
			find.disabled = read.disabled = append.disabled = preview.disabled = input.disabled = titles.disabled = results.inert = value;
			if (value) submit.disabled = true;
		}
		preview.onclick = async () => {
			reset();
			busy(true);
			try {
				const queries = candidates || parse(input.value, titles.checked);
				if (!queries.length) throw Error("未识别到编号或网址。如需查询题名，请勾选上方选项");
				const db = await index(target.libraryID);
				for (const [i, query] of queries.entries()) {
					if (child.closed) return;
					status.textContent = `正在查询 ${i + 1} / ${queries.length}`;
					if (candidates) {
						render(discoveryData(query), {}, db);
						continue;
					}
					if (query.title) element(results, "strong", "题名检索 · " + query.title);
					try {
						const items = await lookup(query);
						if (child.closed) return;
						if (!items.length) throw Error("无结果");
						for (const data of items) render(data, query, db);
					}
					catch {
						failed.push(Object.values(query)[0]);
						element(results, "article", "未取得题录，请核实输入或网络后重试 · " + Object.values(query)[0]);
					}
				}
				update();
			}
			catch (error) { status.textContent = error.message; }
			finally { busy(false); }
		};
		submit.onclick = async () => {
			const batch = selected();
			busy(true);
			cancel.disabled = true;
			try {
				saved = await save(target, batch);
				follow.hidden = false;
				input.value = failed.join("\n");
				reset();
				status.textContent = `已保存 ${batch.length} 条题录`;
			}
			catch (error) { status.textContent = "保存失败 · " + error.message; }
			finally { busy(false); cancel.disabled = false; }
		};
		if (candidates) {
			input.hidden = label.hidden = append.hidden = true;
			body.querySelector("small").textContent = "目标为 Zotero 主窗口选中的文库或分类，可能与图谱范围不同。仅保存所选题录，保存后可查找全文。";
			preview.textContent = "刷新预览";
			preview.onclick();
		}
		else input.focus();
	}

	function open(win, text = "", candidates) {
		const existing = windows.get(win);
		if (existing && !existing.closed) {
			existing.focus();
			const input = existing.document.querySelector("textarea");
			if (candidates || (text && input?.hidden)) throw Error("请先关闭已有的导入窗口，再导入所选文献。");
			if (text && (!input || input.disabled)) throw Error("导入窗口正在处理题录，请稍后重试。");
			if (text && (!input.value || existing.confirm("追加到当前导入窗口？"))) {
				input.value = [input.value, text].filter(Boolean).join("\n");
				input.oninput();
			}
			return existing;
		}
		const pane = win.ZoteroPane;
		const target = { libraryID: pane.getSelectedLibraryID(), collectionID: pane.getSelectedCollection()?.id };
		try { destination(target); }
		catch (error) { if (candidates) throw error; Notices.show(win, error.message); return; }
		const selection = candidates ? [] : pane.getSelectedItems().filter(item => item.libraryID === target.libraryID && item.isRegularItem())
			.map(item => Zotero.Utilities.cleanDOI(item.getField("DOI"))).filter(Boolean);
		const child = win.openDialog("about:blank", "_blank", "chrome,dialog=no,resizable,close,centerscreen,width=740,height=650");
		windows.set(win, child);
		child.addEventListener("load", () => dialog(win, child, target, text, selection, candidates), { once: true });
		return child;
	}

	return { open, candidates: (win, rows) => open(win, "", rows), close: win => windows.get(win)?.close(), parse, lookup, index, plan, save };
})();
