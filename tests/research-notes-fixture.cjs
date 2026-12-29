const { readFileSync } = require("node:fs");
const vm = require("node:vm");

module.exports = function fixture() {
	const records = new Map(), events = [];
	const library = { editable: true, filesEditable: true };
	let counter = 0;
	class Item {
		constructor(type) {
			this.type = type;
			this.id = ++counter;
			this.key = "ITEM" + counter;
			this.libraryID = 1;
		}
		isNote() { return this.type === "note"; }
		isAnnotation() { return this.type === "annotation"; }
		isPDFAttachment() { return this.type === "pdf"; }
		isEmbeddedImageAttachment() { return this.type === "image"; }
		isRegularItem() { return this.type === "paper"; }
		isEditable() { return library.editable; }
		hasChanged() { return !!this.changed; }
		get parentItem() { return records.get(this.parentID); }
		getNote() { return this.html || ""; }
		getField() { return this.title; }
		getAnnotations() { return [...records.values()].filter(n => n.parentID === this.id && n.isAnnotation()).map(n => n.id); }
		setNote(html) {
			this.html = Array.from(html).filter(c => !/\p{Cc}/u.test(c) || "\t\r\n".includes(c)).join("").trim();
			this.changed = true;
		}
		async save() {
			if (this.fail) throw Error("save failed");
			this.saved = this.html;
			this.changed = false;
			records.set(this.id, this);
		}
		async reload() { this.html = this.saved; this.changed = false; }
		async fileExists() { return true; }
		async getFilePathAsync() { return this.url; }
	}
	function add(type, props) {
		const item = Object.assign(new Item(type), props);
		records.set(item.id, item);
		return item;
	}
	function pdf(title) {
		const parent = add("paper", { title });
		return add("pdf", { parentID: parent.id });
	}
	const first = pdf("Atlas · 雪线观测"), second = pdf("Boreal · 冻土监测");
	const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
	const annotation = add("annotation", { parentID: first.id, annotationType: "image", annotationPageLabel: "5",
		annotationComment: "图 2 · 不同高度的观测点", data: { type: "image", image: pixel, position: { pageIndex: 4 }, comment: "图 2 · 不同高度的观测点" } });
	const quote = add("annotation", { parentID: second.id, annotationType: "highlight", annotationPageLabel: "8",
		annotationText: "夏季平均温度", data: { type: "highlight", position: { pageIndex: 7 }, text: "夏季平均温度" } });
	const Zotero = {
		Item, Libraries: { userLibraryID: 1, get: () => library },
		Utilities: { randomString: () => "TOKEN" + ++counter },
		Annotations: { toJSON: note => note.data },
		Attachments: { async importEmbeddedImage({ blob, parentItemID }) {
			if (library.failImage) throw Error("image failed");
			const url = "data:" + blob.type + ";base64," + Buffer.from(await blob.arrayBuffer()).toString("base64");
			return add("image", { parentID: parentItemID, url });
		} },
		File: { generateDataURI: url => url },
		Notes: { _editorInstances: [] },
		DB: { executeTransaction: fn => fn() },
		Search: class {
			addCondition() {}
			search() { return [...records.values()].filter(n => n.isNote()).map(n => n.id); }
		},
		Items: {
			get: id => records.get(id), getAsync: ids => ids.map(id => records.get(id)),
			getByLibraryAndKeyAsync: (libraryID, key) => [...records.values()].find(n => n.key === key && n.libraryID === libraryID),
			loadDataTypes() {}
		},
		CitationGraph: { noteText: html => html.replace(/<[^>]+>/g, ""), selectItem: id => events.push(["select", id]) },
		Reader: { open: (id, location) => events.push(["open", id, location]) }
	};
	const win = { atob, Blob, ZoteroPane: { openNoteWindow: id => events.push(["native", id]) } };
	const source = readFileSync("src/paper-chat.js", "utf8").split("class PaperPanel")[0] + "\n" + readFileSync("src/research-notes.js", "utf8");
	const api = vm.runInNewContext(source + "\nPaperChat.open = recordQuestion; ResearchNotes", { Zotero,
		recordQuestion: (_, pdf, text) => events.push(["ask", pdf.key, text]), ChromeUtils: {
		importESModule: () => ({ FilePicker: class {
			init() {}
			appendFilter() {}
			show() {
				this.file = "notes." + this.defaultExtension;
				this.returnOK = 1;
				this.returnReplace = 2;
				return library.pickerResult ?? this.returnOK;
			}
		} })
	}, BilingualExport: { print: html => events.push(["pdf", html]) },
	IOUtils: { write: (_, bytes) => events.push(["png", bytes]), createUniqueFile: () => "tmp", writeUTF8: (_, text) => events.push(["export", text]), move() {}, remove() {} },
	PathUtils: { parent: () => "" } });
	return { newSession: () => api.workspace(win, 1), library, records, add, first, second, annotation, quote, events, pixel, Zotero };
};
