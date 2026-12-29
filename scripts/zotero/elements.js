/* global Zotero, IOUtils, PROFILE_DATA */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		try {
			await exercise(data);
			await IOUtils.writeUTF8(data + "/result", "PASS Zotero " + Zotero.version + " element navigation, references and chat draft");
		}
		catch (e) { await IOUtils.writeUTF8(data + "/result", "FAIL " + e + "\n" + e.stack); }
	});
}

async function exercise(data) {
	async function wait(find, what) {
		for (let i = 0; i < 120; i++) {
			const value = find();
			if (value) return value;
			await Zotero.Promise.delay(100);
		}
		throw Error("Missing " + what);
	}
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	const win = await wait(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "window");
	await wait(() => Zotero.CitationGraph, "plugin");
	const item = new Zotero.Item("journalArticle");
	item.setField("title", "Fictional winter signals");
	await item.saveTx();
	const pdf = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: item.id });
	const reader = await Zotero.Reader.open(pdf.id);
	await reader._initPromise;
	const doc = reader._iframeWindow.document;
	const button = await wait(() => doc.querySelector(".citation-graph-elements"), "toolbar");
	if (!button.getBoundingClientRect().width) throw Error("Invisible toolbar action");
	button.click();
	const panel = await wait(() => doc.querySelector("#citation-graph-elements"), "panel");
	await wait(() => panel.querySelector(".jump") || panel.querySelector(".list p"), "document analysis");
	const rows = panel.querySelectorAll(".jump");
	if (rows.length !== 4) throw Error("Unexpected elements " + panel.textContent);
	rows[0].click();
	const viewer = reader._internalReader._primaryView._iframeWindow.PDFViewerApplication.pdfViewer;
	await wait(() => viewer.getPageView(0).div.querySelector(".citation-graph-passage"), "highlight");
	panel.querySelector("input[type=checkbox]").click();
	const group = panel.querySelector("select");
	group.value = "参考文献";
	group.dispatchEvent(new doc.defaultView.Event("change"));
	if (!panel.querySelector(".jump")?.textContent.includes("Night skies")) throw Error("Missing reference");
	panel.querySelector("input[type=checkbox]").click();
	const capture = [...panel.querySelectorAll("button")].find(button => button.textContent === "框选截图");
	capture.click();
	await wait(() => doc.querySelector(".citation-graph-capture"), "capture");
	const frame = reader._internalReader._primaryView._iframe.getBoundingClientRect();
	const canvas = viewer.getPageView(0).canvas.getBoundingClientRect();
	const outer = reader._iframe.getBoundingClientRect();
	function drag(type, x, y) {
		win.windowUtils.sendMouseEvent(type, outer.left + frame.left + canvas.left + x * canvas.width / 500,
			outer.top + frame.top + canvas.top + y * canvas.height / 700, 0, 1, 0);
	}
	drag("mousedown", 85, 120);
	drag("mousemove", 210, 230);
	drag("mouseup", 210, 230);
	await wait(() => panel.querySelector(".pictures img"), "capture preview");
	panel.querySelector(".ask").click();
	const chat = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector("#selection")?.textContent.includes("Winter signal")
		&& win.document.querySelector(".citation-graph-chat").contentDocument, "chat selection");
	if (!chat.querySelector("#selection").textContent.includes("Night skies") || chat.querySelector(".assistant")) throw Error("Wrong draft");
	if (!chat.querySelector("#attachments img")) throw Error("Missing screenshot");
	if (panel.isConnected || pdf.getAnnotations().length) throw Error("Unexpected state after opening chat");
}
