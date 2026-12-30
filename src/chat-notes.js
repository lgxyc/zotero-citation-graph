/* exported ChatNotes */
/* global Zotero, ChromeUtils, IOUtils, PathUtils, paperMarkdown, NativeNotes */
"use strict";

var ChatNotes = (() => {
	const escape = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	const markdown = paperMarkdown();
	markdown.disable("reference");
	markdown.renderer.rules.formula = (tokens, i) => {
		const { block, content } = tokens[i];
		const math = escape(content);
		return block ? '<pre class="math">$$' + math + '$$</pre>' : '<span class="math">$' + math + '$</span>';
	};

	function link(attachment, key, page, label) {
		const library = attachment.libraryID === Zotero.Libraries.userLibraryID
			? "library" : "groups/" + Zotero.Groups.getGroupIDFromLibraryID(attachment.libraryID);
		if (!/^[A-Z0-9]+$/.test(key || "")) return escape(label);
		if (page === undefined) return '<a href="zotero://select/' + library + '/items/' + key + '">' + escape(label) + "</a>";
		if (!Number.isSafeInteger(page) || page < 1) return escape(label);
		return '<a href="zotero://open-pdf/' + library + '/items/' + key + '?page=' + page + '">' + escape(label) + "</a>";
	}

	markdown.renderer.rules.page = (tokens, i, options, { attachment, message, transcript }) => {
		const { source: ordinal, explicit, quote } = tokens[i].meta;
		const page = Number(tokens[i].content);
		const raw = "[" + (explicit ? "S" + ordinal + " " : "") + "p. " + page + "]";
		if (!message) return raw + (quote ? "⟦" + escape(quote) + "⟧" : "");
		const source = message.sources?.[ordinal - 1];
		if (source?.kind === "摘要" || !source?.pages?.includes(page) || (!explicit && message.sources.length > 1))
			return raw + (transcript && quote ? "⟦" + escape(quote) + "⟧" : "") + "（未匹配来源）";
		const title = source.title || (attachment.parentItem || attachment).getField("title");
		let html = link(attachment, source.key, page, title + " · p. " + page);
		if (quote) {
			const verified = source.quotes?.some(q => q.page === page && q.text === quote);
			html += verified ? "（资料摘录）" : "（引文待核对）";
			if (transcript || (verified && !message.comparison && message.sources.length === 1)) html += "「" + escape(quote) + "」";
		}
		return html;
	};

	async function save(attachment, message, selection, win) {
		if (message?.role !== "assistant" || message.interrupted || !message.text) throw Error("请选择已完成的回答");
		const text = selection ?? message.text;
		if (typeof text !== "string" || !text.trim() || !message.text.includes(text)) throw Error("请选择同一回答中的原文");
		const standalone = message.comparison === true || message.sources?.length > 1;
		const html = markdown.render(text, { attachment, message }) + coverage(attachment, message, standalone);
		return NativeNotes.add(win, attachment, html, standalone);
	}

	async function excerpts(win, pdf, entries, images = []) {
		if (!entries.length && !images.length) throw Error("请先选择内容");
		const title = (pdf.parentItem || pdf).getField("title");
		let html = "";
		for (const { text, translation, page } of [...entries, ...images]) {
			if (!Number.isSafeInteger(page) || page < 1) throw Error("原文页码无效");
			if (text) html += "<blockquote>" + markdown.render(text) + "</blockquote>";
			if (translation) html += markdown.render(translation);
			html += "<p>" + link(pdf, pdf.key, page, title + " · p. " + page) + "</p>";
		}
		return NativeNotes.add(win, pdf, html, false, images);
	}

	function coverage(attachment, message, comparison = false) {
		const html = [];
		for (const [i, source] of (message.sources || []).entries()) {
			if (!source.title) continue;
			const title = "S" + (i + 1) + " · " + source.title;
			const page = source.kind === "摘要" ? undefined : source.pages?.[0];
			const label = link(attachment, source.key, page, title);
			const status = source.kind === "摘要" ? (source.abstract ? "仅摘要" : "缺少摘要") :
				[source.kind, source.totalPages && (source.pages.length + " / " + source.totalPages + " 页"),
					source.partial && "仅相关片段", comparison && source.pages?.length > 0 && ("PDF 页码 " + source.pages.join("、")), (source.quotes?.length || 0) + " 处引文匹配"].filter(Boolean).join(" · ");
			html.push("<p>" + label + " · " + escape(status) + "</p>");
			if (!comparison) continue;
			if (source.kind === "摘要") {
				if (source.abstract) html.push("<blockquote><p>" + escape(source.abstract) + "</p></blockquote>");
				continue;
			}
			if (!source.quotes?.length) html.push("<p>未匹配到逐字引文</p>");
			for (const quote of source.quotes || []) {
				if (!source.pages.includes(quote.page)) continue;
				html.push("<blockquote><p>" + link(attachment, source.key, quote.page, "p. " + quote.page)
					+ " " + escape(quote.text) + "</p></blockquote>");
			}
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
				user ? "<p>" + escape(message.text) + "</p>" : markdown.render(message.text, { attachment, message, transcript: true }));
			if (message.context?.selection) html.push("<blockquote>" + escape(message.context.selection) + "</blockquote>");
			if (message.imageIndices?.length) {
				html.push("<small>主问题附图 " + escape(message.imageIndices.map(i => i + 1).join("、")) + "</small>");
			}
			else if (message.reuseImages) html.push("<small>包含主问题图片</small>");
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

	return { save, excerpts, transcript, exportSession };
})();
