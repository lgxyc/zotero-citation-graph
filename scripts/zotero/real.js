/* global Zotero, IOUtils, fixture, checkRealRanges, checkRealRestart, resumeRealRestart, checkRealSaved, checkRealPaste, importPaper, realInput, runProbe, checkRealGraph, checkRealPane, checkRealScope, checkRealSettings, checkRealResearch, checkRealAnnotation, checkRealSelection, checkRealChat, checkRealBilingual, checkRealVision, checkRealDialog, checkRealSummary, checkRealFilters, checkRealPrompts, checkRealTools, checkRealRecovery, checkRealExtraction */
/* exported startup */
function startup() {
	runProbe(async data => {
		const pause = ms => Zotero.Promise.delay(ms);
		async function wait(find, label, ms = 15000) {
			const end = Date.now() + ms;
			while (Date.now() < end) {
				const value = await find();
				if (value) return value;
				await pause(100);
			}
			throw Error("Timed out waiting for " + label);
		}
		if (!Zotero.getMainWindow()) Zotero.openMainWindow();
		const win = await wait(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "library");
		win.resizeTo(1440, 960);
		const journal = fixture.output + "/" + fixture.case + ".json";
		const log = fixture.case === "restart" && await IOUtils.exists(journal) ? await IOUtils.readJSON(journal) : [];
		async function record(step, details) {
			log.push({ step, details, time: new Date().toISOString() });
			await IOUtils.writeUTF8(journal, JSON.stringify(log, null, 2));
		}
		async function shot(name, target = win) {
			await pause(500);
			const canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
			canvas.width = target.innerWidth;
			canvas.height = target.innerHeight;
			canvas.getContext("2d").drawWindow(target, 0, 0, canvas.width, canvas.height, "white");
			const bytes = Uint8Array.from(win.atob(canvas.toDataURL().split(",")[1]), c => c.charCodeAt(0));
			await IOUtils.write(fixture.output + "/" + fixture.case + "-" + name + ".png", bytes);
		}
		try {
			await Zotero.Libraries.get(Zotero.Libraries.userLibraryID).waitForDataLoad("item");
			await wait(() => win.ZoteroPane.itemsView && win.ZoteroPane.collectionsView, "items");
			await win.ZoteroPane.itemsView.waitForLoad();
			await Zotero.Schema.schemaUpdatePromise;
			async function switchTab(id) {
				await click(await wait(() => [...win.document.querySelectorAll('.tab[data-id="' + id + '"]')]
					.find(el => el.getBoundingClientRect().width), "tab " + id));
				await wait(() => win.Zotero_Tabs.selectedID === id, "active tab " + id);
			}
			const context = { win, wait, shot, record, switchTab, ...realInput(win) };
			const { click, key } = context;
			if (fixture.case === "restart" && log.length) {
				const saved = log.find(entry => entry.step === "persisted").details;
				await resumeRealRestart(context, saved);
				await record("pass", Zotero.version);
				return "Zotero " + Zotero.version + " restart";
			}
			async function ingest(index, count, expected) {
				const paper = fixture.papers[index];
				const { title, date, DOI } = paper;
				const { item, pdf } = await importPaper({ ...context, paper, keyword: fixture.case === "filters" && ["Self-attention", "Pre-training"][index] });
				const original = await IOUtils.read(paper.path);
				const imported = await IOUtils.read(await pdf.getFilePathAsync());
				if (imported.length !== original.length || imported.some((byte, i) => original[i] !== byte))
					throw Error("Imported file differs from cached PDF");
				if (item.getField("date") !== date || item.getCreators().length !== paper.creators.length)
					throw Error("Unexpected imported year or authors");
				const { text, totalPages } = await Zotero.PDFWorker.getFullText(pdf.id, null);
				const pages = text.split("\f").map(page => page.replace(/\s+/g, " "));
				if (totalPages !== count || (paper.derivative === "scan" ? text.trim() : !pages[0].includes(expected))) throw Error("Unexpected original: " + title);
				await record("import", { title, DOI, date, url: paper.url, sha256: paper.sha256, totalPages, derivative: paper.derivative, firstPage: paper.derivative === "scan" ? "" : expected });
				return { item, pdf, pages };
			}
			const { item, pdf, pages } = await ingest(0, 15, fixture.case === "ocr" ? "41.8" : "The dominant sequence transduction models");
			Object.assign(context, { item, pdf, pages });
			if (fixture.case === "saved") context.other = (await ingest(1, 16, "We introduce a new language representation model")).item;
			if (["graph", "research", "filters", "prompts", "tools"].includes(fixture.case)) {
				const { item: other, pdf: otherPDF } = await ingest(1, 16, "We introduce a new language representation model");
				async function selectBoth() {
					const row = paper => [...win.document.querySelectorAll("#zotero-items-tree .row")].find(el => el.textContent.includes(paper.getField("title")));
					await click(await wait(() => row(item), "Attention row"));
					await click(row(other), { metaKey: true });
					await wait(() => [item, other].every(paper => win.ZoteroPane.getSelectedItems().includes(paper)), "two selected papers");
					return row(other);
				}
				async function choose(menu, target, action, direction = "ArrowDown") {
					await wait(() => menu.state === "open" && !target.hidden, "open menu");
					for (let i = 0; i < menu.children.length && !target.hasAttribute("_moz-menuactive"); i++) {
						if (menu.state !== "open") throw Error("Menu closed while selecting " + target.label);
						await key(direction);
					}
					if (!target.hasAttribute("_moz-menuactive")) throw Error("Cannot select " + target.label);
					await record("menu", { label: target.label });
					await key(action);
				}
				const selected = await selectBoth();
				await shot("selected");
				await click(selected, { type: "contextmenu", button: 2 });
				const menu = win.document.querySelector("#zotero-itemmenu");
				await choose(menu, menu.querySelector(".zotero-menuitem-relate-items"), "Enter");
				await wait(() => item.relatedItems.includes(other.key) && other.relatedItems.includes(item.key), "related papers");
				async function openFromMenu(row, kind) {
					await click(row, { type: "contextmenu", button: 2 });
					const popup = win.document.getElementById("zotero-" + kind + "menu");
					const command = await wait(() => popup.state === "open" && popup.querySelector('[data-l10n-id="citation-graph-' + kind + '-open"]'), kind + " graph command");
					let trusted = false;
					command.addEventListener("command", event => { trusted = event.isTrusted; }, { once: true });
					await choose(popup, command, "Enter", "ArrowUp");
					await wait(() => trusted, "trusted " + kind + " graph command", 3000);
				}
				Object.assign(context, { other, otherPDF, choose, selectBoth, openFromMenu });
				await record("related", [item.key, other.key]);
				if (fixture.mcp) {
					if (Zotero.Server.port !== fixture.mcp) throw Error("Wrong isolated API port");
					await IOUtils.writeJSON(data + "/mcp-ready.json", { itemKey: item.key, pdfKey: pdf.key });
					await wait(() => IOUtils.exists(data + "/mcp-done"), "live MCP client", 120000);
					await record("mcp", { port: fixture.mcp });
					if (fixture.singleWrite) {
						const title = "Multi-head attention";
						const child = await wait(() => item.getNotes().map(id => Zotero.Items.get(id))
							.find(note => note.getNote().includes(title) && note.hasTag("Self-attention")), "matching child note");
						const row = text => [...win.document.querySelectorAll("#zotero-items-tree .row")].find(el => el.textContent.includes(text));
						await click(row(item.getField("title")));
						if (!row(title)) await key("ArrowRight");
						await click(await wait(() => row(title), "visible note"));
						await wait(() => win.ZoteroPane.getSelectedItems()[0]?.key === child.key, "selected child note");
						await Zotero.Promise.delay(800);
						await shot("note");
						await record("readback", { parent: item.key, note: child.key, tags: child.getTags(), body: child.getNote() });
						await record("pass", Zotero.version);
						return "Zotero " + Zotero.version + " MCP write";
					}
				}
			}
			if (fixture.case === "filters") {
				const { item: companion } = await importPaper({ ...context, paper: fixture.papers[2], keyword: "Machine translation" });
				context.companion = companion;
			}
			const compare = fixture.case === "research";
			if (compare) await context.openFromMenu(await context.selectBoth(), "item");
			else await click(await wait(() => win.document.getElementById("citation-graph-toolbar"), "toolbar"));
			const graph = await wait(() => {
				const doc = Zotero.CitationGraph._tabs.get(win.Zotero_Tabs.selectedID)?.iframe.contentDocument;
				return doc?.querySelector(".node.paper[transform]") && !doc.querySelector("#app").inert
					&& !doc.querySelector("#scopes").inert && doc.querySelector("#scopes").value === (compare ? "items" : "library") && doc;
			}, "library graph");
			const graphTab = win.Zotero_Tabs.selectedID;
			Object.assign(context, { graph, graphTab });
			if (fixture.case === "graph") {
				await checkRealGraph(context);
				await checkRealPane(context);
				await checkRealScope(context);
				await checkRealSettings(context);
			}
			else if (fixture.case === "saved") await checkRealSaved(context);
			else if (fixture.case === "filters") await checkRealFilters(context);
			else if (fixture.case === "tools") await checkRealTools(context);
			else if (fixture.case === "research") await checkRealResearch(context);
			else {
				const node = [...graph.querySelectorAll(".node.paper")].find(el => el.getAttribute("aria-label").startsWith(item.getField("title")));
				await click(node.querySelector(".hit"));
				await click(await wait(() => graph.querySelector("#panel [data-open-pdf]:enabled"), "open PDF"));
				const reader = await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID), "PDF reader");
				await reader._initPromise;
				const view = reader._internalReader._primaryView;
				await view.initializedPromise;
				const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
				await wait(() => viewer.getPageView(0)?.canvas, "first page canvas");
				if (reader.itemID !== pdf.id || viewer.pagesCount !== 15 || (fixture.case !== "scan" && !pages[3]?.includes("Multi-Head Attention"))) throw Error("Wrong PDF or page count");
				await record("reader", { pages: viewer.pagesCount, page4: fixture.case === "scan" ? "image only" : "Multi-Head Attention" });
				Object.assign(context, { reader, viewer, view });
				if (fixture.case === "annotation") await checkRealAnnotation(context);
				else if (fixture.case === "selection") await checkRealSelection(context);
				else if (fixture.case === "chat") await checkRealChat(context);
				else if (fixture.case === "ranges") await checkRealRanges(context);
				else if (fixture.case === "restart") {
					await checkRealRestart(context);
					await IOUtils.writeUTF8(data + "/result", "RESTART");
					await key("q", { metaKey: true });
					await pause(30000);
					throw Error("Cmd+Q did not quit Zotero");
				}
				else if (fixture.case === "bilingual") await checkRealBilingual(context);
				else if (["scan", "ocr", "mineru"].includes(fixture.case)) await checkRealExtraction(context);
				else if (fixture.case === "recovery") await checkRealRecovery(context);
				else if (fixture.case === "paste") await checkRealPaste(context);
				else if (fixture.case === "vision") await checkRealVision(context);
				else if (fixture.case === "dialog") await checkRealDialog(context);
				else if (fixture.case === "summary") await checkRealSummary(context);
				else if (fixture.case === "prompts") await checkRealPrompts(context);
				else throw Error("Unknown check");
			}
			await record("pass", Zotero.version);
			return "Zotero " + Zotero.version + " " + fixture.case;
		}
		catch (error) {
			await record("failure", String(error));
			const interrupted = /^(Isolated Zotero window lost focus|Cannot activate isolated Zotero|Menu closed while selecting |Obscured )/.test(error.message)
				|| (!win.document.hasFocus() && /^(Capture point outside reader|Missing trusted import command|Timed out waiting for (focused capture overlay|tools graph |typed question|rendered Figure 2))/.test(error.message));
			if (interrupted) await record("desktop-interruption", { focused: win.document.hasFocus() });
			await shot("failure");
			throw error;
		}
	});
}
