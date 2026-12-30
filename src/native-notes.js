/* exported NativeNotes */
/* global Zotero, validatedImages */
"use strict";

var NativeNotes = (() => {
	const writes = new WeakMap();

	// ChatDock hides the deck but leaves its selected editor intact. Never guess
	// from the global editor registry, which includes other tabs and windows.
	function target(win, pdf) {
		const tabs = win?.Zotero_Tabs;
		if (tabs?.selectedType !== "reader" || Zotero.Reader.getByTabID(tabs.selectedID)?.itemID !== pdf.id) return {};
		const pane = win.ZoteroContextPane;
		const editor = pane.activeEditor;
		const context = pane.context._getCurrentNotesContext();
		if (!context || Number(context.libraryID) !== pdf.libraryID) throw Error("请等待当前文库的笔记加载完成");
		if (editor && context.mode === "childNote" && context.tabNotesDeck.selectedPanel?.getAttribute("data-tab-id") !== tabs.selectedID)
			throw Error("请等待当前标签页的笔记加载完成");
		if (!editor && pane.context.mode === "notes" && context.mode !== "notesList")
			throw Error("请展开笔记侧栏并确认当前笔记");
		return { editor, context, tab: tabs.selectedID };
	}

	function writable(pdf) {
		if (pdf.deleted || pdf.parentItem?.deleted || (pdf.parentItem && pdf.parentItem.libraryID !== pdf.libraryID)
			|| Zotero.Libraries.get(pdf.libraryID)?.editable !== true)
			throw Error("当前文库或条目不可写");
	}

	async function insert(win, pdf, destination, html, images) {
		const { editor, tab } = destination;
		const note = editor.item;
		const instance = editor.getCurrentInstance();
		function check() {
			writable(pdf);
			const current = target(win, pdf);
			if (!instance || current.tab !== tab || current.editor !== editor || editor.getCurrentInstance() !== instance
				|| editor.item !== note || instance._item !== note || !note?.isNote() || note.libraryID !== pdf.libraryID
				|| note.deleted || note.parentItem?.deleted || !note.isEditable() || instance._readOnly || instance._disableSaving
				|| !instance._iframeWindow || !editor.isConnected)
				throw Error("笔记不可写或已切换，请重新确认当前笔记");
		}
		check();
		await instance._initPromise;
		check();
		if (images.length) {
			if (instance._filesReadOnly) throw Error("当前文库不允许保存图片");
			await instance._ensureNoteCreated();
			check();
			const annotations = images.map(({ url }) => ({ image: url }));
			await instance.importImages(annotations);
			check();
			for (const { imageAttachmentKey: key } of annotations) {
				if (!/^[A-Z0-9]+$/.test(key || "")) throw Error("图片导入失败");
				html += '<p><img data-attachment-key="' + key + '"></p>';
			}
		}
		// Same insertion command as Zotero 10 EditorInstance.insertAnnotations.
		instance._postMessage({ action: "insertHTML", pos: null, html });
		return "已发送至当前笔记";
	}

	async function write(win, pdf, html, standalone, images) {
		writable(pdf);
		const destination = standalone ? {} : target(win, pdf);
		if (destination.editor) return insert(win, pdf, destination, html, images);
		if (images.length) throw Error("请先在阅读器中打开要接收截图的笔记");
		const note = new Zotero.Item("note");
		note.libraryID = pdf.libraryID;
		if (!standalone) {
			const parent = pdf.isRegularItem() ? pdf : pdf.parentItem;
			if (!parent || parent.libraryID !== pdf.libraryID || !parent.isRegularItem() || !parent.isEditable())
				throw Error("请打开同库笔记或为 PDF 选择可编辑的父条目");
			note.parentID = parent.id;
		}
		note.setNote('<div data-schema-version="9">' + html + '</div>');
		await note.saveTx({ skipSelect: true });
		if (standalone) return "已保存为独立笔记";
		if (destination.context?.mode === "notesList" && !win.ZoteroContextPane.collapsed) {
			try {
				const current = target(win, pdf);
				if (current.tab === destination.tab && current.context === destination.context && !current.editor) {
					win.ZoteroContextPane.context.mode = "notes";
					current.context._setPinnedNote(note);
				}
			}
			catch (error) { Zotero.logError(error); }
		}
		return "已保存到论文子笔记";
	}

	async function add(win, pdf, html, standalone = false, captures = []) {
		const previous = writes.get(pdf);
		if (previous?.pending || (previous?.html === html && Date.now() - previous.time < 800))
			throw Error("请勿重复添加");
		const entry = { pending: true, html };
		writes.set(pdf, entry);
		try {
			const result = await write(win, pdf, html, standalone, captures.length ? validatedImages(captures) : []);
			entry.pending = false;
			entry.time = Date.now();
			return result;
		}
		catch (error) {
			writes.delete(pdf);
			throw error;
		}
	}

	return { add };
})();
