/* exported ChatNotes */
/* global Zotero */
"use strict";

var ChatNotes = {
	async save(attachment, message, selection) {
		if (message?.role !== "assistant" || !message.text) throw Error("请先选择回答");
		const text = selection || message.text;
		if (typeof text !== "string" || !message.text.includes(text)) throw Error("请选择同一回答中的原文");
		const parent = attachment.parentItem;
		if (!parent) throw Error("请先为独立 PDF 创建父条目");
		const library = attachment.libraryID === Zotero.Libraries.userLibraryID
			? "library" : "groups/" + Zotero.Groups.getGroupIDFromLibraryID(attachment.libraryID);
		const escape = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
		const html = escape(text).replace(/\[(?:S(\d+) )?p\.\s*(\d+)\](?:⟦[^⟧]*⟧)?|\$\$[\s\S]+?\$\$|\$[^$\n]+\$/g,
			(match, ordinal, page) => {
				if (!page) return '<span class="math">' + match + '</span>';
				const source = message.sources?.[Number(ordinal || 1) - 1];
				const key = source?.key || (!ordinal && attachment.key);
				if (!key || !/^[A-Z0-9]+$/.test(key) || (source && !source.pages.includes(Number(page)))) return match;
				return '<a href="zotero://open-pdf/' + library + '/items/' + key + '?page=' + page + '">' +
					escape(source?.title || parent.getField("title")) + ' · p. ' + page + '</a>';
			});
		const note = new Zotero.Item("note");
		note.libraryID = attachment.libraryID;
		note.parentID = parent.id;
		note.setNote('<div data-schema-version="9"><p>' + html.replaceAll("\n", "<br>") + "</p></div>");
		await note.saveTx();
	}
};
