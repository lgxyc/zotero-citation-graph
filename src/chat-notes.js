/* exported ChatNotes */
/* global Zotero, ChromeUtils, IOUtils, PathUtils */
"use strict";

var ChatNotes = (() => {
	const escape = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	const citation = /\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\](?:⟦([^⟧\n]{1,500})⟧)?|\$\$[\s\S]+?\$\$|\$[^$\n]+\$/gi;

	function link(attachment, key, page, label) {
		const library = attachment.libraryID === Zotero.Libraries.userLibraryID
			? "library" : "groups/" + Zotero.Groups.getGroupIDFromLibraryID(attachment.libraryID);
		if (!/^[A-Z0-9]+$/.test(key || "") || !Number.isSafeInteger(page) || page < 1) return escape(label);
		return '<a href="zotero://open-pdf/' + library + '/items/' + key + '?page=' + page + '">' + escape(label) + "</a>";
	}

	function answer(attachment, message, text = message.text, saving = false) {
		let start = 0, html = "";
		for (const match of text.matchAll(citation)) {
			const [raw, ordinal, number, quote] = match;
			html += escape(text.slice(start, match.index));
			start = match.index + raw.length;
			if (!number) {
				html += '<span class="math">' + escape(raw) + "</span>";
				continue;
			}
			const source = message.sources?.[Number(ordinal || 1) - 1];
			const page = Number(number);
			if (!page || (!ordinal && message.sources?.length > 1) || (source ? !source.pages.includes(page) : ordinal || message.sources?.length)) {
				html += escape(saving ? raw.split("⟦")[0] : raw) + "（未匹配来源）";
				continue;
			}
			const title = source?.title || (attachment.parentItem || attachment).getField("title");
			html += link(attachment, source?.key || attachment.key, page, title + " · p. " + page);
			if (quote) {
				const verified = source?.quotes?.some(q => q.page === page && q.text === quote);
				html += verified ? "（资料摘录）" : "（引文待核对）";
				if (verified || !saving) html += "「" + escape(quote) + "」";
			}
		}
		return (html + escape(text.slice(start))).replaceAll("\n", "<br>");
	}

	async function save(attachment, message, selection) {
		if (message?.role !== "assistant" || !message.text) throw Error("请先选择回答");
		const text = selection || message.text;
		if (typeof text !== "string" || !message.text.includes(text)) throw Error("请选择同一回答中的原文");
		const parent = attachment.isRegularItem?.() ? attachment : attachment.parentItem;
		if (!parent) throw Error("请先为独立 PDF 创建父条目");
		if (parent.deleted || attachment.deleted || Zotero.Libraries.get?.(attachment.libraryID)?.editable === false) throw Error("当前文库或条目不可写");
		const note = new Zotero.Item("note");
		note.libraryID = attachment.libraryID;
		note.parentID = parent.id;
		note.setNote('<div data-schema-version="9"><p>' + answer(attachment, message, text, true) + "</p>" + coverage(attachment, message) + "</div>");
		await note.saveTx();
	}

	function coverage(attachment, message) {
		const html = [];
		for (const [i, source] of (message.sources || []).entries()) {
			if (!source.title) continue;
			const title = "S" + (i + 1) + " · " + source.title;
			const page = source.quotes?.[0]?.page || source.pages?.[0];
			const label = page ? link(attachment, source.key, page, title) : escape(title);
			const status = source.kind === "摘要" ? (source.abstract ? "仅摘要" : "缺少摘要") :
				[source.kind, source.totalPages && (source.pages.length + " / " + source.totalPages + " 页"),
					source.partial && "仅相关片段", (source.quotes?.length || 0) + " 处引文匹配"].filter(Boolean).join(" · ");
			html.push("<p>" + label + " · " + escape(status) + "</p>");
		}
		for (const warning of message.warnings || []) html.push("<p>" + escape(warning) + "</p>");
		return html.join("");
	}

	function transcript(attachment, session) {
		const html = ['<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
			'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">',
			'<meta name="viewport" content="width=device-width,initial-scale=1">',
			"<title>" + escape(session.title) + "</title>",
			"<style>body{font:17px/1.7 system-ui;max-width:48rem;margin:auto;padding:2rem;overflow-wrap:anywhere}img{max-width:100%}aside{border-left:3px solid #74859a;padding-left:1em}p{white-space:pre-wrap}a{color:#175584}</style>",
			"<h1>" + escape(session.title) + "</h1><p>" + escape((attachment.parentItem || attachment).getField("title")) + "</p>"];
		function turn(message) {
			const user = message.role === "user";
			html.push("<h3>" + (user ? "提问" : "回答") + (message.interrupted ? "（已中断）" : "") + "</h3>",
				"<p>" + (user ? escape(message.text) : answer(attachment, message)) + "</p>");
			if (message.context?.selection) html.push("<blockquote>" + escape(message.context.selection) + "</blockquote>");
			if (message.reuseImages) html.push("<small>包含主问题图片</small>");
			for (const { url, page } of message.images || []) {
				if (!/^data:image\/(?:png|jpeg);base64,[a-z0-9+/]+=*$/i.test(url)) continue;
				html.push('<figure><img alt="问题附图" src="' + url + '">');
				if (page) html.push(link(attachment, attachment.key, page, "p. " + page));
				html.push("</figure>");
			}
			html.push(coverage(attachment, message));
		}
		for (const [index, message] of session.messages.entries()) {
			turn(message);
			for (const thread of session.sideThreads || []) {
				if (thread.index !== index || !thread.messages.length) continue;
				html.push("<aside><h2>侧聊</h2><blockquote>" + escape(thread.quote || thread.title) + "</blockquote>");
				thread.messages.forEach(turn);
				html.push("</aside>");
			}
		}
		return html.join("\n") + "</html>";
	}

	async function exportSession(win, attachment, session) {
		if (!session.messages.length) throw Error("当前会话还没有消息");
		const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		const picker = new FilePicker();
		picker.init(win, "导出主对话、侧聊和图片", picker.modeSave);
		picker.appendFilter("HTML", "*.html");
		picker.defaultExtension = "html";
		picker.defaultString = session.title.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").slice(0, 60) + ".html";
		const output = transcript(attachment, session);
		const status = await picker.show();
		if (status !== picker.returnOK && status !== picker.returnReplace) return false;
		if (!/\.html?$/i.test(picker.file)) throw Error("请使用 .html 扩展名");
		const path = picker.file;
		const temp = await IOUtils.createUniqueFile(PathUtils.parent(path), ".chat.html", 0o600);
		try {
			await IOUtils.writeUTF8(temp, output);
			await IOUtils.move(temp, path, { noOverwrite: status === picker.returnOK });
		}
		finally { await IOUtils.remove(temp, { ignoreAbsent: true }); }
		return true;
	}

	return { save, transcript, exportSession };
})();
