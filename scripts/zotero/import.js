/* global Zotero, IOUtils, PROFILE_DATA */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = message => IOUtils.writeUTF8(data + "/result", message);
		try {
			await exercise();
			await report("PASS Zotero " + Zotero.version + " import preview, collection assignment, DOI enrichment and duplicate detection");
		}
		catch (error) { await report("FAIL " + error + "\n" + error.stack); }
	});
}

async function exercise() {
	async function wait(check, description) {
		for (let i = 0; i < 100; i++) {
			if (check()) return;
			await Zotero.Promise.delay(100);
		}
		throw Error(description);
	}
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	await wait(() => Zotero.CitationGraph && Zotero.getMainWindow()?.ZoteroPane?.collectionsView, "library window");
	const pane = Zotero.getMainWindow().ZoteroPane;
	const collection = new Zotero.Collection();
	collection.name = "Fictional import";
	await collection.saveTx();
	await pane.collectionsView.selectCollection(collection.id);
	await wait(() => pane.getSelectedCollection()?.id === collection.id, "collection selection");
	const doi = "10.9999/fictional-example";
	const existing = new Zotero.Item("journalArticle");
	existing.setField("title", "Preserve this title");
	existing.setField("DOI", doi);
	existing.setCollections([collection.id]);
	await existing.saveTx();
	await pane.selectItem(existing.id);
	Zotero.Translate.Search = class {
		setIdentifier(input) { this.doi = input.DOI; }
		getTranslators() { return []; }
		setTranslator() {}
		async translate(options) {
			if (options.libraryID !== false) throw Error("Unexpected automatic save");
			return [{ itemType: "journalArticle", title: "Fictional glacier", DOI: this.doi,
				date: "2020", creators: [{ firstName: "Alex", lastName: "Sample", creatorType: "author" }] }];
		}
	};
	const child = Zotero.CitationGraph.openPaperImport("https://example.invalid/page");
	await wait(() => child.document.querySelector("textarea"), "import window");
	const doc = child.document;
	const preview = doc.querySelector("button");
	const save = doc.querySelector("button.primary");
	const status = () => doc.querySelector("output").textContent;
	const append = doc.querySelector("footer button:nth-child(2)");
	if (append.hidden) throw Error("Missing DOI selection");
	append.click();
	if (!doc.querySelector("textarea").value.includes(doi)) throw Error("No selected DOI");
	preview.click();
	await wait(() => !preview.disabled, "preview");
	const checks = doc.querySelectorAll("article input[type=checkbox]");
	if (checks.length !== 2 || existing.getField("date") || collection.getChildItems().length !== 1) throw Error(doc.body.textContent);
	if (Array.from(checks).some(check => check.disabled || check.checked)) throw Error(doc.body.textContent);
	for (const check of checks) check.click();
	doc.querySelector("input[type=text]").value = "Fictional page";
	doc.querySelector("input[type=text]").dispatchEvent(new child.Event("input"));
	save.click();
	await wait(() => !preview.disabled, "saving");
	if (!status().includes("已保存") || existing.getField("title") !== "Preserve this title"
		|| existing.getField("date") !== "2020" || existing.numCreators() !== 1
		|| !collection.getChildItems().some(item => item.getField("title") === "Fictional page")) throw Error(doc.body.textContent);
	doc.querySelector("textarea").value = "https://example.invalid/page";
	preview.click();
	await wait(() => !preview.disabled, "second preview");
	if (!doc.querySelector("article input")?.disabled || !save.disabled) throw Error("Duplicate not blocked");
	child.close();
}
