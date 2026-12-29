/* global Components, Services, Zotero, IOUtils, PROFILE_DATA */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = text => IOUtils.writeUTF8(data + "/result", text);
		try {
			await exercise(data);
			await report("PASS Zotero " + Zotero.version + " library, graph and reader chat buttons, PDF retrieval, Codex answer, two-column citation highlights and cleanup, clipboard image, multi-image vision and restored screenshots, session rename and restore, drafts, standalone chat, note export, cross-paper retrieval and navigation");
		}
		catch (error) {
			await report("FAIL " + error + "\n" + error.stack);
		}
	});
}

async function exercise(data) {
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	let doc;
	async function wait(find, name) {
		for (let i = 0; i < (name === "answer" ? 400 : 200); i++) {
			const error = doc?.querySelector("#error")?.textContent;
			if (error) throw Error(error);
			const value = find();
			if (value) return value;
			await Zotero.Promise.delay(100);
		}
		throw Error("Missing " + name);
	}
	const win = await wait(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "window");
	const plugin = await wait(() => Zotero.CitationGraph, "plugin");
	const item = new Zotero.Item("journalArticle");
	item.setField("title", "Fictional winter signals");
	await item.saveTx();
	const pdf = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: item.id });
	const rail = () => {
		const id = win.Zotero_Tabs.selectedType === "library" ? "zotero-view-item-sidenav" : "zotero-context-pane-sidenav";
		const button = win.document.querySelector("#" + id + " .citation-graph-chat-toggle");
		if (!button) return;
		const rect = button.getBoundingClientRect();
		const hit = win.document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
		if (rect.width >= 20 && rect.height >= 20 && button.contains(hit)) return button;
	};
	const open = async () => {
		const frame = await wait(() => win.document.querySelector(".citation-graph-chat"), "chat");
		doc = await wait(() => frame.contentDocument?.querySelector("#question")?.ownerDocument, "composer");
		const bounds = frame.getBoundingClientRect();
		if (!rail() || bounds.width < 200 || bounds.height < 250 || bounds.right > rail().getBoundingClientRect().left + 1) {
			throw Error("Chat must fit beside the native side navigation " + win.Zotero_Tabs.selectedType);
		}
	};
	await win.ZoteroPane.selectItem(item.id);
	const libraryButton = await wait(rail, "library side navigation");
	libraryButton.click();
	await open();
	await wait(() => doc.querySelector("#title")?.textContent === "Fictional winter signals", "library paper");
	doc.querySelector("#close").click();
	doc = null;
	await wait(() => !win.document.querySelector(".citation-graph-chat"), "library close");
	await plugin.openGraph({ type: "library", libraryID: item.libraryID }, win, String(item.id));
	await wait(() => [...plugin._tabs.values()][0]?.iframe.contentDocument?.querySelector("#panel [data-open-chat]"), "graph chat button");
	const button = await wait(rail, "visible ChatGPT button in graph side navigation");
	button.click();
	await open();
	await wait(() => doc.querySelector("#model").value, "models");
	doc.querySelector("#settings").click();
	await wait(() => doc.querySelector("#model").getBoundingClientRect().width > 0, "model settings");
	doc.querySelector("#settings").click();
	function send(question) {
		const input = doc.querySelector("#question");
		input.value = question;
		input.dispatchEvent(new doc.defaultView.Event("input"));
		doc.querySelector("#send").click();
	}
	send("What color is the winter signal? What does the telescope record? Give two short answers in that order. Cite each separately using the required page and exact sentence format. Join the line-broken word ultraviolet.");
	await wait(() => doc.querySelector(".assistant")?.textContent.toLowerCase().includes("turquoise"), "answer");
	await wait(() => !doc.querySelector("#new").disabled, "turn completion");
	const citations = doc.querySelectorAll("button[data-quote]");
	if (citations.length !== 2) throw Error("Expected two grounded citations: " + doc.querySelector(".assistant").textContent);
	const citation = citations[0];
	citation.click();
	doc = null;
	await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)?.itemID === pdf.id, "reader");
	const reader = Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
	const viewer = await wait(() => reader._internalReader?._lastView?._iframeWindow?.PDFViewerApplication?.pdfViewer, "PDF viewer");
	const page = await wait(() => viewer.getPageView(0)?.div, "PDF page");
	const highlight = () => page.querySelector(".citation-graph-passage");
	const left = await wait(highlight, "left passage");
	const rect = page.getBoundingClientRect();
	const first = left.firstElementChild.getBoundingClientRect();
	if (first.left >= rect.left + rect.width / 2 || first.top >= rect.top + rect.height / 2) throw Error("Wrong left passage");
	const scale = viewer.currentScale;
	await wait(rail, "reader side navigation");
	if (!win.document.querySelector(".citation-graph-chat")) rail().click();
	await open();
	await wait(() => doc.querySelector(".assistant"), "reader history");
	doc.querySelectorAll("button[data-quote]")[1].click();
	const right = await wait(() => highlight() !== left && highlight(), "right passage");
	await Zotero.Promise.delay(400);
	const bounds = page.getBoundingClientRect();
	if (!right.getAnimations().length) throw Error("Missing highlight fade");
	if (right.children.length < 2 || [...right.children].some(el => {
		const line = el.getBoundingClientRect();
		return line.width <= 0 || line.bottom < 0 || line.top > page.ownerDocument.defaultView.innerHeight || line.left < bounds.left + bounds.width / 2 || line.top < bounds.top + bounds.height / 2;
	})) throw Error("Wrong right passage");
	await Zotero.Promise.delay(3500);
	if (highlight() || viewer.currentScale !== scale || pdf.getAnnotations().length) throw Error("Highlight changed reader state");
	const content = doc.defaultView;
	const blob = await new Promise(resolve => doc.createElement("canvas").toBlob(resolve));
	const file = new content.File(Components.utils.cloneInto([blob], content), "sample.png", Components.utils.cloneInto({ type: "image/png" }, content));
	const init = Components.utils.cloneInto({ bubbles: true, cancelable: true }, content);
	const paste = new content.Event("paste", init);
	Object.defineProperty(paste.wrappedJSObject, "clipboardData", { value: Components.utils.cloneInto({ files: [file] }, content) });
	if (doc.querySelector("#question").dispatchEvent(paste)) throw Error("Paste ignored");
	const remove = await wait(() => doc.querySelector("#attachments .remove-image"), "clipboard image");
	remove.click();
	const view = reader._internalReader._lastView;
	const capture = await wait(() => doc.querySelector("#capture:enabled"), "capture button");
	const overlay = () => view._iframe.ownerDocument.querySelector(".citation-graph-capture");
	capture.click();
	const cancelled = await wait(overlay, "capture cancel");
	const owner = cancelled.ownerDocument.defaultView;
	if (cancelled.ownerDocument.activeElement !== cancelled) throw Error("Capture missing focus");
	cancelled.dispatchEvent(new owner.KeyboardEvent("keydown", Components.utils.cloneInto({ key: "Escape", bubbles: true }, owner)));
	await wait(() => !overlay(), "dismissed screenshot");
	viewer.container.scrollTop = (viewer.container.scrollHeight - viewer.container.clientHeight) / 2;
	await Zotero.Promise.delay(300);
	for (const x of [100, 260]) {
		capture.click();
		await wait(overlay, "capture layer");
		const frame = view._iframe.getBoundingClientRect();
		const canvas = viewer.getPageView(0).canvas.getBoundingClientRect();
		const outer = reader._iframe.getBoundingClientRect();
		function drag(type, px, py) {
			win.windowUtils.sendMouseEvent(type,
				outer.left + frame.left + canvas.left + px * canvas.width / 500,
				outer.top + frame.top + canvas.top + py * canvas.height / 700, 0, 1, 0);
		}
		drag("mousedown", x, 290);
		drag("mousemove", x + 140, 420);
		drag("mouseup", x + 140, 420);
		await wait(() => !overlay() && doc.querySelectorAll("#attachments img").length === (x === 100 ? 1 : 2), "screenshot preview");
	}
	send("Name each attached image's color and geometric shape, in order. Reply in English.");
	await wait(() => doc.querySelectorAll(".assistant").length === 2 && !doc.querySelector("#new").disabled, "vision response");
	const vision = doc.querySelectorAll(".assistant")[1].textContent;
	if (!/red.*triangle.*green.*square/is.test(vision)) throw Error("Unexpected visual answer: " + vision);
	if (pdf.getAnnotations().length) throw Error("Screenshot created a PDF annotation");
	doc.querySelector(".image-page").click();
	await wait(highlight, "image region");
	doc.querySelector(".note").click();
	await wait(() => item.getNotes().length, "child note");
	if (!Zotero.Items.get(item.getNotes()[0]).getNote().includes("open-pdf/")) throw Error("Note missing PDF link");
	doc.querySelector("#history").click();
	await wait(() => doc.querySelector("#rename").getBoundingClientRect().width > 0, "history menu");
	doc.querySelector("#rename").click();
	doc.querySelector("#edit input").value = "Winter";
	doc.querySelector("#edit button[type=submit]").click();
	await wait(() => doc.querySelector("#session").selectedOptions[0]?.text === "Winter", "rename");
	doc.querySelector("#new").click();
	await wait(() => doc.querySelector("#session").options.length === 2, "new session");
	doc.querySelector("#question").value = "Draft question";
	doc.querySelector("#question").dispatchEvent(new doc.defaultView.Event("input"));
	await Zotero.Promise.delay(80);
	rail().click();
	doc = null;
	await wait(() => !win.document.querySelector(".citation-graph-chat"), "close");
	if (reader._iframeWindow.document.querySelector('button[title="询问当前论文"]')) throw Error("Duplicate reader chat action");
	(await wait(rail, "reader side navigation")).click();
	await open();
	const sessions = await wait(() => doc.querySelector("#session").options.length === 2 && doc.querySelector("#session"), "saved sessions");
	await wait(() => doc.querySelector("#question").value === "Draft question", "restored draft");
	if (sessions.options[1].text !== "Winter") throw Error("Lost session name");
	doc.querySelector("#history").click();
	sessions.selectedIndex = 1;
	sessions.dispatchEvent(new doc.defaultView.Event("change"));
	await wait(() => doc.querySelector(".assistant")?.textContent.toLowerCase().includes("turquoise"), "restored answer");
	await wait(() => doc.querySelector("#model").value, "restored model");
	await wait(() => [...doc.querySelectorAll(".user img")].filter(img => img.naturalWidth > 0).length === 2, "restored screenshots");
	doc.querySelector("#float").click();
	doc = null;
	doc = await wait(() => {
		for (const w of Services.wm.getEnumerator(null)) {
			if (w === win) continue;
			const child = w.document.querySelector(".citation-graph-chat")?.contentDocument;
			if (child?.querySelector(".assistant")) return child;
		}
	}, "floating history");
	doc.querySelector("#float").click();
	doc = null;
	await open();
	await wait(() => doc.querySelector(".assistant"), "redocked history");
	send("Explain the winter signal.");
	await wait(() => !doc.querySelector("#stop").hidden, "active follow-up");
	doc.querySelector("#close").click();
	doc = null;
	await wait(() => !win.document.querySelector(".citation-graph-chat"), "close during generation");
	rail().click();
	await open();
	await wait(() => doc.querySelectorAll(".user")[2]?.textContent === "Explain the winter signal.", "saved pending question");
	if (!doc.querySelector(".assistant")?.textContent.toLowerCase().includes("turquoise")) throw Error("Lost previous answer");
	const second = new Zotero.Item("journalArticle");
	second.setField("title", "Fictional summer signals");
	await second.saveTx();
	const other = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: second.id });
	await wait(() => doc.querySelector("#model").value, "model after cancellation");
	doc.querySelector("#research").click();
	const match = await wait(() => doc.querySelector(".research-item"), "second paper");
	match.click();
	await wait(() => doc.querySelector("#sourceChips").textContent.includes("summer"), "source chip");
	send("Compare the winter signal in both sources in one sentence. Cite both sources.");
	await wait(() => doc.querySelector(".sources [data-source='2']") && !doc.querySelector("#new").disabled, "two sources");
	doc.querySelector(".sources [data-source='2']").click();
	await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)?.itemID === other.id, "secondary PDF");
	await open();
	await wait(() => doc.querySelector(".sources [data-source='2']"), "retained primary conversation");
}
