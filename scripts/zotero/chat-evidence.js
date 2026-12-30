/* global Zotero, Services, IOUtils, PathUtils, PROFILE_DATA, ChromeUtils */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		try {
			await check(data);
			await IOUtils.writeUTF8(data + "/result", "PASS Zotero " + Zotero.version + " detached papers, side note, offline evidence export");
		}
		catch (error) {
			await IOUtils.writeUTF8(data + "/result", "FAIL " + error + "\n" + error.stack);
		}
	});
}

async function check(data) {
	async function wait(find, label) {
		for (let i = 0; i < 200; i++) {
			const value = await find();
			if (value) return value;
			await Zotero.Promise.delay(50);
		}
		throw Error(label);
	}
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	const win = await wait(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "window");
	const plugin = await wait(() => Zotero.CitationGraph, "plugin");
	const folder = PathUtils.join(PathUtils.profileDir, "citation-graph-chat");
	await IOUtils.makeDirectory(folder);
	async function open(title) {
		const item = new Zotero.Item("journalArticle");
		item.setField("title", title);
		await item.saveTx();
		const pdf = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: item.id });
		const messages = [{ role: "user", text: title }, { role: "assistant", text: "Answer [p. 1]⟦winter⟧",
			sources: [{ key: pdf.key, title, pages: [1], quotes: [{ page: 1, text: "winter" }] }] }];
		const sideThreads = [{ id: "side", index: 1, quote: "Answer", title: "Side", messages }];
		await IOUtils.writeJSON(PathUtils.join(folder, pdf.libraryID + "-" + pdf.key + ".json"), {
			active: "a", sessions: [{ id: "a", title, messages, sideThreads }]
		});
		await plugin.openPDF(item.id, new Set([item.id]), item.libraryID, true);
		const doc = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector(".sideOpen")?.ownerDocument, title);
		return { item, doc, pdf };
	}
	const first = await open("Fictional winter");
	first.doc.querySelector("#float").click();
	const floating = await wait(() => {
		for (const w of Services.wm.getEnumerator(null)) {
			if (w === win) continue;
			const doc = w.document.querySelector(".citation-graph-chat")?.contentDocument;
			if (doc?.querySelector(".assistant")) return doc;
		}
	}, "floating window");
	const second = await open("Fictional summer");
	const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
	const path = data + "/chat.html";
	class FixturePicker extends FilePicker {
		get file() { return path; }
		async show() { return this.returnOK; }
	}
	const scope = { Zotero, IOUtils, PathUtils, ChromeUtils: { importESModule: () => ({ FilePicker: FixturePicker }) } };
	for (const file of ["content/lib/chat/markdown-it.min.js", "content/paper-markdown.js", "src/chat-notes.js"])
		Services.scriptloader.loadSubScript(plugin.rootURI + file, scope);
	const saved = await IOUtils.readJSON(PathUtils.join(folder, second.pdf.libraryID + "-" + second.pdf.key + ".json"));
	await scope.ChatNotes.exportSession(win, second.pdf, saved.sessions[0]);
	const output = await IOUtils.readUTF8(path);
	if (!output.includes("Fictional summer") || !output.includes("侧聊") || output.includes("Fictional winter")) throw Error("Wrong transcript");
	floating.querySelector(".sideOpen").click();
	(await wait(() => floating.querySelector("#sideMessages .note"), "side note")).click();
	await wait(() => first.item.getNotes().length, "saved note");
	const html = Zotero.Items.get(first.item.getNotes()[0]).getNote();
	if (!html.includes("资料摘录") || !html.includes("open-pdf/") || second.item.getNotes().length) throw Error(html);
	second.doc.querySelector("#close").click();
	await wait(() => !win.document.querySelector(".citation-graph-chat"), "dock closed");
	floating.querySelector("#float").click();
	await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector(".assistant"), "redock");
}
