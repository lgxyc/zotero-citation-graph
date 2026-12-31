/* global Zotero, PROFILE_DATA, Services, IOUtils, Components, ChromeUtils */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = text => IOUtils.writeUTF8(data + "/result", text);
		try {
			if (!Zotero.getMainWindow()) Zotero.openMainWindow();
			for (let n = 0; n < 150 && (!Zotero.CitationGraph || !Zotero.getMainWindow()?.Zotero_Tabs); n++) await Zotero.Promise.delay(100);
			const plugin = Zotero.CitationGraph;
			if (!plugin) throw Error("Missing plugin");
			const wait = async fn => {
				for (let i = 0; i < 350; i++) {
					const value = fn();
					if (value) return value;
					await Zotero.Promise.delay(100);
				}
				throw Error("Timeout " + fn);
			};
			const item = new Zotero.Item("journalArticle");
			item.setField("title", "Winter signals");
			await item.saveTx();
			const pdf = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: item.id });
			const reader = await Zotero.Reader.open(pdf.id);
			const doc = await wait(() => reader._iframeWindow?.document?.querySelector(".citation-graph-bilingual")?.ownerDocument);
			const toolbar = doc.querySelector(".citation-graph-bilingual");
			await wait(() => reader._internalReader?._primaryView?._iframeWindow?.PDFViewerApplication?.pdfViewer?.pagesCount);
			toolbar.dispatchEvent(new doc.defaultView.MouseEvent("click", { shiftKey: true }));
			await wait(() => doc.querySelector(".cg-target") || doc.querySelector(".cg-pages .cg-error"));
			if (doc.querySelector(".cg-pages .cg-error")) throw Error(doc.querySelector(".cg-pages .cg-error").textContent);
			if (!doc.querySelector(".cg-target").textContent.trim()) throw Error("Empty translation");
			const buttons = [];
			plugin.renderSelectionPopup({ reader, doc, params: { annotation: { text: "A winter night." } }, append: el => buttons.push(el) });
			buttons.find(el => el.textContent === "翻译选区").click();
			await wait(() => doc.querySelector('.cg-selection-translation [aria-busy="false"]'));
			const result = doc.querySelector('.cg-selection-translation [aria-busy="false"]').textContent;
			if (!/\p{Script=Han}/u.test(result) || result.includes("重试")) throw Error(result);
			doc.querySelector(".cg-selection-translation button").click();
			if (doc.querySelector(".cg-selection-translation")) throw Error("Popup did not close");
			toolbar.click();
			const scope = { Zotero, ChromeUtils, Components };
			Services.scriptloader.loadSubScript(plugin.rootURI + "src/bilingual-export.js", scope);
			const pages = [{ index: 0, paragraphs: [{ text: "The winter signal is turquoise.", translation: "冬季信号呈蓝绿色。" }] },
				{ index: 1, paragraphs: [{ text: "Forest", translation: "森林" }] }];
			const output = scope.BilingualExport;
			for (const both of [true, false]) await output.print(output.html("Snow & Rain", pages, both), data + "/" + both + ".pdf", false);
			await report("PASS Zotero " + Zotero.version + " page and selection translation, popup close, bilingual and translation PDF generation");
		}
		catch (error) { await report("FAIL " + error + "\n" + error.stack); }
	});
}
