/* exported ResearchNotes */
/* global Notices, Zotero, ChromeUtils, IOUtils, PathUtils, PaperChat, validatedImages, BilingualExport */
"use strict";

var ResearchNotes = (() => {
	const windows = new Map();
	const uri = "resource://citationgraph/research-notes.html";
	const prefix = '<div data-schema-version="9" data-research-notes="1"><p>';
	const picture = /!\[图表\]\(attachment:([A-Z0-9]+)\)/g;
	const link = /\[([^\]\n]+)\]\((zotero:\/\/(?:open-pdf|select)\/(?:library|groups\/\d+)\/items\/[A-Z0-9]+(?:[?#][\w%&=.,-]*)?)\)/g;
	const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	const label = title => title.replace(/[[\]\r\n]/g, " ").trim() || "未命名";
	const title = item => (item.parentItem || item).getField("title") || "未命名文献";

	// Round-trip only our exact format. A native edit, including an invisible formatting
	// change, transfers ownership to Zotero's rich-text editor.
	function markup(text) {
		const body = text.replace(/\r\n?/g, "\n").split("\n").map(line => {
			let cursor = 0, html = "";
			for (const match of line.matchAll(new RegExp(link.source + "|" + picture.source + "|\\$[^$\\n]+\\$", "g"))) {
				const [raw, caption, href, key] = match;
				html += escape(line.slice(cursor, match.index));
				if (key) html += '<img data-attachment-key="' + key + '">';
				else if (href) html += '<a href="' + escape(href) + '">' + escape(caption) + '</a>';
				else html += '<span class="math">' + escape(raw) + '</span>';
				cursor = match.index + raw.length;
			}
			return html + escape(line.slice(cursor));
		});
		return prefix + body.join("</p><p>") + "</p></div>";
	}

	function source(html) {
		if (!html.startsWith(prefix)) return;
		const text = html.slice(prefix.length, -10).replaceAll("</p><p>", "\n")
			.replace(/<img data-attachment-key="([A-Z0-9]+)">/g, "![图表](attachment:$1)")
			.replace(/<a href="([^"]+)">([^<]*)<\/a>/g, "[$2]($1)")
			.replace(/<span class="math">([^<]*)<\/span>/g, "$1")
			.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
		if (markup(text) === html) return text;
	}

	// Rebuild a passive document. Never pass HTML, links or arbitrary attributes from the content frame to the printer.
	function printable(node) {
		if (typeof node === "string") return escape(node);
		if (!Array.isArray(node)) throw Error("笔记格式无效");
		const [tag, value, ...children] = node;
		if (tag === "annotation") return "";
		if (tag === "img") {
			const [{ url }] = validatedImages([{ url: value }]);
			return '<img src="' + url + '">';
		}
		const body = children.map(printable).join("");
		if (tag === "br" || tag === "hr") return "<" + tag + ">";
		if (tag === "math") return '<math display="' + (value === "block" ? "block" : "inline") + '">' + body + "</math>";
		if (typeof tag !== "string" || !/^(article|h[1-6]|p|strong|em|s|mark|span|pre|code|blockquote|ul|ol|li|table|thead|tbody|tr|td|th|semantics|m(?:i|n|o|s|text|row|frac|space|sqrt|root|sup|sub|subsup|over|under|underover|table|tr|td|style|padded|phantom|enclose|multiscripts|prescripts))$/.test(tag)) return body;
		return "<" + tag + ">" + body + "</" + tag + ">";
	}

	async function exportNote(win, text, format = "md", data) {
		if (!["md", "png", "pdf"].includes(format)) throw Error("不支持的导出格式");
		const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		const picker = new FilePicker();
		const label = format === "md" ? "Markdown" : format.toUpperCase();
		picker.init(win, "导出 " + label + " 笔记", picker.modeSave);
		picker.appendFilter(label, "*." + format);
		picker.defaultExtension = format;
		picker.defaultString = (text.split("\n")[0].replace(/^#+\s*/, "").replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").slice(0, 60) || "笔记") + "." + format;
		const result = await picker.show();
		if (![picker.returnOK, picker.returnReplace].includes(result)) return false;
		if (!picker.file.toLowerCase().endsWith("." + format)) throw Error("请使用 ." + format + " 扩展名");
		if (format !== "md" && result === picker.returnReplace) throw Error("为保护现有附件，请选择新的文件名。");
		if (format === "pdf") {
			const html = `<!doctype html><meta charset="utf-8">
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
				<style>@page{size:A4;margin:18mm}body{font:11pt/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
				h1,h2,h3{break-after:avoid}img{display:block;max-width:100%;max-height:230mm}pre{white-space:pre-wrap}
				table{border-collapse:collapse}td,th{border:1px solid #aaa;padding:4px}blockquote{border-left:2px solid #bbb;padding-left:1em}</style>`;
			await BilingualExport.print(html + printable(data), picker.file, false);
			return true;
		}
		const temp = await IOUtils.createUniqueFile(PathUtils.parent(picker.file), ".notes." + format, 0o600);
		try {
			if (format === "png") {
				if (typeof data !== "string" || data.length > 48 * 1024 * 1024 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data)) throw Error("图片无效或过大，请改用 PDF。");
				await IOUtils.write(temp, Uint8Array.from(win.atob(data.split(",")[1]), c => c.charCodeAt(0)));
			}
			else await IOUtils.writeUTF8(temp, text);
			await IOUtils.move(temp, picker.file, { noOverwrite: result === picker.returnOK });
		}
		finally { await IOUtils.remove(temp, { ignoreAbsent: true }); }
		return true;
	}

	function workspace(win, libraryID) {
		const library = Zotero.Libraries.get(libraryID);
		const scope = libraryID === Zotero.Libraries.userLibraryID ? "library" : "groups/" + Zotero.Groups.getGroupIDFromLibraryID(libraryID);
		const images = new Map();
		let revision, active, saving = false;
		function valid(item) {
			return item && !item.deleted && !item.parentItem?.deleted && item.libraryID === libraryID;
		}
		async function resolve(key) {
			if (typeof key !== "string" || !/^[A-Z0-9]+$/.test(key)) throw Error("来源编号无效");
			const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
			if (!valid(item)) throw Error("来源已移除或不在当前文库");
			return item;
		}
		function entry(note) {
			const html = note.getNote();
			const markdown = source(html);
			const text = markdown ?? Zotero.CitationGraph.noteText(html);
			return { key: note.key, parent: note.parentItem?.key, parentTitle: note.parentItem?.getField("title"),
				title: text.trim().split("\n")[0].replace(/^#+\s*/, "").slice(0, 110) || "未命名笔记",
				text, native: markdown === undefined, editable: library.editable && note.isEditable() };
		}
		async function catalog() {
			const search = new Zotero.Search();
			search.libraryID = libraryID;
			search.addCondition("itemType", "is", "note");
			const ids = await search.search();
			if (!ids.length) return [];
			const notes = (await Zotero.Items.getAsync(ids)).filter(note => valid(note) && note.isNote());
			await Zotero.Items.loadDataTypes(notes, ["note"]);
			return notes.filter(valid).map(entry);
		}
		async function evidence(pdf, items) {
			const blocks = [], pictures = {};
			for (const item of items) {
				const attachment = item.key ? await resolve(item.key) : pdf;
				if (!valid(attachment)) throw Error("来源文献不可用");
				const page = item.page;
				if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || !attachment.isPDFAttachment())) throw Error("原文页码无效");
				const lines = [];
				if (item.text) lines.push(String(item.text).split(/\r?\n/).map(line => "> " + line).join("\n"));
				if (item.url) {
					const [{ url }] = validatedImages([item]);
					const token = "DRAFT" + Zotero.Utilities.randomString(16).toUpperCase();
					images.set(token, { url });
					pictures[token] = url;
					lines.push("![图表](attachment:" + token + ")");
				}
				if (page || item.key) {
					const action = page ? "open-pdf" : "select";
					let href = "zotero://" + action + "/" + scope + "/items/" + attachment.key;
					if (page) href += "?page=" + page;
					if (page && /^[A-Z0-9]+$/.test(item.annotationKey || "")) href += "&annotation=" + item.annotationKey;
					lines.push("[" + label(title(attachment)) + (page ? " · p. " + page : "") + "](" + href + ")");
				}
				blocks.push(lines.join("\n"));
			}
			return { text: blocks.join("\n\n"), pictures };
		}
		async function annotations() {
			if (active.isRegularItem()) return [];
			await Zotero.Items.loadDataTypes([active], ["childItems"]);
			const ids = active.getAnnotations(false, true);
			if (!ids.length) return [];
			const items = await Zotero.Items.getAsync(ids);
			await Zotero.Items.loadDataTypes(items, ["annotation"]);
			return items.filter(item => valid(item) && item.parentID === active.id).map(item => ({
				key: item.key, type: item.annotationType, text: [item.annotationText, item.annotationComment].filter(Boolean).join("\n"),
				page: item.annotationPageLabel
			}));
		}
		async function excerpt(key) {
			const note = await resolve(key);
			const pdf = active;
			if (!note.isAnnotation() || note.parentID !== pdf.id) throw Error("批注不属于当前论文");
			await Zotero.Items.loadDataTypes([note], ["annotation", "annotationDeferred", "tags"]);
			const annotation = await Zotero.Annotations.toJSON(note);
			if (["image", "ink"].includes(annotation.type) && !annotation.image) throw Error("图片尚未生成，请在阅读器中查看该批注后重试");
			return evidence(pdf, [{ page: annotation.position.pageIndex + 1, annotationKey: note.key, url: annotation.image,
				text: [annotation.text, annotation.comment].filter(Boolean).join("\n") }]);
		}
		function remember(note) {
			revision = { id: note.id, key: note.key, parent: note.parentID, html: note.getNote() };
			return entry(note);
		}
		function check(key) {
			if (!library.editable) throw Error("当前文库为只读");
			if (!key) return;
			if (revision?.key !== key) throw Error("请重新打开这篇笔记");
			const note = Zotero.Items.get(revision.id);
			if (!valid(note) || !note.isNote() || note.key !== key || !note.isEditable() || note.parentID !== revision.parent
				|| note.hasChanged() || note.getNote() !== revision.html || source(revision.html) === undefined) {
				throw Error("笔记已变更或不可编辑，请先导出草稿，再重新打开");
			}
			if (Zotero.Notes?._editorInstances?.some(editor => editor.itemID === note.id)) throw Error("请先关闭 Zotero 中打开的这篇笔记");
			return note;
		}
		async function write(key, parent, text) {
			let note, pending;
			try {
				await Zotero.DB.executeTransaction(async () => {
					note = check(key);
					if (!note) {
						note = new Zotero.Item("note");
						note.libraryID = libraryID;
						if (parent) {
							if (!valid(parent) || !parent.isRegularItem() || !parent.isEditable()) throw Error("父条目已移除或只读");
							note.parentID = parent.id;
						}
					}
					const html = markup(text);
					note.setNote(html);
					// Zotero strips control characters in setNote. Track the actual cached
					// value so a failed write only reloads our own pending edit.
					pending = note.getNote();
					if (pending !== html) throw Error("笔记包含不支持的字符");
					await note.save({ skipSelect: true });
				});
			}
			catch (error) {
				if (key && note && note.getNote() === pending) await note.reload(["note"], true);
				throw error;
			}
			return remember(note);
		}
		async function image(key, owner) {
			if (images.has(key)) return images.get(key).url;
			const file = await resolve(key);
			if (!owner || !file.isEmbeddedImageAttachment() || file.parentID !== owner.id) throw Error("笔记图片来源无效");
			if (!await file.fileExists()) throw Error("本地未找到笔记图片");
			return Zotero.File.generateDataURI(await file.getFilePathAsync(), file.attachmentContentType);
		}
		async function save({ key, parent, text }) {
			if (typeof text !== "string" || !text.trim()) throw Error("请先填写笔记");
			if (/\p{Cc}/u.test(text.replace(/[\r\n\t]/g, ""))) throw Error("笔记包含不支持的字符");
			let owner = check(key);
			const paper = !key && parent ? await resolve(parent) : null;
			const keys = new Set(Array.from(text.matchAll(picture), match => match[1]));
			for (const id of keys) {
				if (images.has(id)) {
					if (!library.filesEditable) throw Error("当前文库不允许保存图片");
				}
				else await image(id, owner);
			}
			// importEmbeddedImage starts its own transaction and requires a saved parent.
			// Preserve the draft and the new parent key if any image must be retried.
			let created;
			if (!owner && keys.size) {
				created = await write(null, paper, text.replace(picture, "（图表待保存）"));
				key = created.key;
			}
			try {
				if (created) owner = check(key);
				for (const id of keys) {
					const staged = images.get(id);
					if (!staged) continue;
					if (staged.file?.parentID !== owner.id) {
						check(key);
						const [header, data] = staged.url.split(",");
						const bytes = Uint8Array.from(win.atob(data), c => c.charCodeAt(0));
						const blob = new win.Blob([bytes], { type: header.slice(5, -7) });
						staged.file = await Zotero.Attachments.importEmbeddedImage({ blob, parentItemID: owner.id, saveOptions: { skipSelect: true } });
					}
					text = text.replaceAll("(attachment:" + id + ")", "(attachment:" + staged.file.key + ")");
				}
				const note = await write(key, paper, text);
				for (const id of keys) images.delete(id);
				return { note };
			}
			catch (error) {
				if (!created) throw error;
				return { created, error: "已保存文字，图片尚未全部写入。请重试保存。" + error.message };
			}
		}
		async function handle(request) {
			const { action, key, text } = request;
			switch (action) {
				case "catalog": return catalog();
				case "annotations": return annotations();
				case "excerpt": return excerpt(key);
				case "read": {
					const note = await resolve(key);
					if (!note.isNote()) throw Error("未找到笔记");
					await Zotero.Items.loadDataTypes([note], ["note"]);
					return remember(note);
				}
				case "save":
					if (saving) throw Error("笔记正在保存");
					saving = true;
					try { return await save(request); }
					finally { saving = false; }
				case "image": return image(key, revision && Zotero.Items.get(revision.id));
				case "select": {
					const item = await resolve(key);
					if (item.isNote()) win.ZoteroPane.openNoteWindow(item.id);
					else await Zotero.CitationGraph.selectItem(item.id);
					break;
				}
				case "page": {
					const pdf = await resolve(key);
					const { page, annotation } = request;
					if (!pdf.isPDFAttachment() || !Number.isSafeInteger(page) || page < 1 || !await pdf.fileExists()) throw Error("本地 PDF 或页码不可用");
					let target = { pageIndex: page - 1 };
					if (annotation) {
						const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, annotation);
						if (valid(note) && note.isAnnotation() && note.parentID === pdf.id) target = { annotationID: annotation };
					}
					await Zotero.Reader.open(pdf.id, target);
					break;
				}
				case "ask":
					if (typeof text !== "string" || !text.trim() || !valid(active)) throw Error("请在笔记中选择提问内容");
					return PaperChat.open(win, active, text);
				case "export": {
					if (typeof text !== "string" || !text.trim()) throw Error("笔记为空");
					if (request.format && request.format !== "md") return exportNote(win, text, request.format, request.data);
					let output = text;
					for (const [, id] of text.matchAll(picture)) {
						const url = await image(id, revision && Zotero.Items.get(revision.id));
						output = output.replaceAll("(attachment:" + id + ")", "(" + url + ")");
					}
					return exportNote(win, output);
				}
				default: throw Error("不支持的笔记操作");
			}
		}
		return { handle, async context(pdf, items) {
			if (!valid(pdf) || !(pdf.isPDFAttachment() || pdf.isRegularItem())) throw Error("来源文献已移除");
			const insert = await evidence(pdf, items);
			active = pdf;
			return { scope, comparison: items.some(item => item.key), editable: library.editable, parent: pdf.isRegularItem() ? pdf.key : pdf.parentItem?.key, pdf: pdf.key, title: title(pdf), insert };
		} };
	}

	async function create(win, libraryID) {
		const child = win.openDialog("about:blank", "_blank", "chrome,dialog=no,resizable,minimizable,close,width=560,height=720");
		try {
			await new Promise((resolve, reject) => {
				child.addEventListener("load", resolve, { once: true });
				child.addEventListener("DOMWindowClose", () => reject(Error("笔记窗口已关闭")), { once: true });
			});
			const session = workspace(win, libraryID);
			const doc = child.document;
			doc.title = "研究笔记";
			doc.body.style.cssText = "margin:0;overflow:hidden";
			const frame = doc.createXULElement("browser");
			frame.setAttribute("type", "content");
			frame.setAttribute("src", uri);
			frame.style.cssText = "display:block;width:100vw;height:100vh;border:0;background:Canvas";
			doc.body.append(frame);
			await Zotero.CitationGraph.whenLoaded(frame);
			const post = data => {
				if (frame.contentDocument?.documentURI === uri) frame.contentWindow.postMessage(data, "*");
			};
			let dirty = false;
			frame.contentWindow.addEventListener("message", async event => {
				const request = event.data;
				if (event.source !== event.currentTarget || request?.type !== "research-notes" || frame.contentDocument?.documentURI !== uri) return;
				if (request.action === "dirty") {
					dirty = request.dirty;
					return;
				}
				const id = request.id;
				try { post({ type: "notes-response", id, result: await session.handle(request) }); }
				catch (error) { post({ type: "notes-response", id, error: error.message || String(error) }); }
			});
			child.addEventListener("DOMWindowClose", event => {
				if (dirty && !child.confirm("还有未保存的笔记，放弃更改并关闭？")) event.preventDefault();
			});
			child.addEventListener("unload", () => windows.delete(libraryID), { once: true });
			return { child, async show(pdf, items) {
				post({ type: "notes-context", context: await session.context(pdf, items) });
				child.focus();
			} };
		}
		catch (error) {
			child?.close();
			throw error;
		}
	}

	async function open(win, pdf, items = []) {
		const id = pdf.libraryID;
		if (!windows.has(id)) windows.set(id, create(win, id).catch(error => {
			windows.delete(id);
			throw error;
		}));
		const panel = await windows.get(id);
		await panel.show(pdf, items);
	}

	function button(doc, pdf, append, items) {
		const node = doc.createElement("button");
		node.type = "button";
		node.textContent = items ? "摘入笔记" : "笔记";
		node.title = items ? "将选区和原页链接插入研究笔记" : "研究笔记 · 论文笔记与独立笔记";
		node.className = items ? "toolbar-button wide-button" : "citation-graph-notes";
		node.setAttribute("data-tabstop", "1");
		node.style.cssText = items ? "width:100%" : "width:auto;min-width:36px;height:28px;padding:0 5px;cursor:pointer;font-size:12px;white-space:nowrap";
		node.addEventListener("click", () => {
			const win = Zotero.getMainWindow();
			open(win, pdf, items).catch(error => Notices.show(doc.defaultView || win, error.message || String(error)));
		});
		append(node);
	}
	function toolbar({ doc, reader, append }) {
		const pdf = reader.itemID && Zotero.Items.get(reader.itemID);
		if (pdf && !pdf.deleted && pdf.isPDFAttachment()) button(doc, pdf, append);
	}
	function selection(doc, pdf, annotation, append) {
		const page = annotation?.position?.pageIndex;
		if (annotation?.text && Number.isInteger(page) && page >= 0) button(doc, pdf, append, [{ text: annotation.text, page: page + 1 }]);
	}
	function shutdown() {
		for (const panel of windows.values()) panel.then(({ child }) => child.close()).catch(error => Zotero.logError(error));
		windows.clear();
	}
	return { open, toolbar, selection, shutdown, workspace };
})();
