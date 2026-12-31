/* exported CitationGraph */
/* global PaperImport */
/* global Notices, Zotero, CitationGraphResolver, CGReading, PaperChat, ChatDock, ParallelReader */

"use strict";

// Symbols stay on the host when a node is serialized or sent to a preview.
const noteSource = Symbol("noteSource");
const noteEntities = { "&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
const summaryPattern = /^[ \t]*(?:摘要|abstract)[ \t]*[:：][ \t]*(.+)$/im;

function selectionPosition(position) {
	const { pageIndex, rects, nextPageRects } = position || {};
	const valid = lines => Array.isArray(lines) && lines.length && lines.every(rect =>
		Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite));
	if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || !valid(rects) || (nextPageRects && !valid(nextPageRects))) return;
	const copy = lines => Array.from(lines, rect => Array.from(rect));
	return { pageIndex, rects: copy(rects), ...(nextPageRects && { nextPageRects: copy(nextPageRects) }) };
}

function editSelection(doc, button, submit) {
	const bar = doc.createElement("div");
	bar.className = "citation-graph-quote";
	bar.style.cssText = "display:flex;align-items:center;gap:3px;padding:3px 3px 3px 9px;border:1px solid #8885;border-radius:18px;background:var(--color-background);box-shadow:0 1px 3px #0001";
	const input = doc.createElement("input");
	input.type = "text";
	input.placeholder = "添加可选评论…";
	input.maxLength = 4000;
	input.setAttribute("aria-label", "选文评论");
	input.setAttribute("data-tabstop", "1");
	input.style.cssText = "flex:1;min-width:0;padding:0;border:none;background:transparent;color:inherit;font:inherit;user-select:text";
	bar.append(input);
	function action(name, label, glyph) {
		const node = doc.createElement("button");
		node.type = "button";
		node.className = name;
		node.title = label;
		node.textContent = glyph;
		node.setAttribute("aria-label", label);
		node.setAttribute("data-tabstop", "1");
		node.style.cssText = "display:grid;place-items:center;padding:0;width:23px;height:23px;border-radius:50%;font:15px/1 system-ui;cursor:pointer";
		bar.append(node);
		return node;
	}
	const cancel = action("cancel", "取消", "×");
	const confirm = action("confirm", "加入提问", "✓");
	confirm.style.background = "var(--fill-primary)";
	confirm.style.color = "var(--color-background)";
	const close = () => bar.replaceWith(button);
	async function save() {
		if (confirm.disabled) return;
		confirm.disabled = true;
		try {
			if (await submit(input.value.trim(), bar) && bar.isConnected) close();
		}
		finally { confirm.disabled = false; }
	}
	cancel.addEventListener("click", close);
	confirm.addEventListener("click", save);
	input.addEventListener("keydown", event => {
		if (event.isComposing || !["Escape", "Enter"].includes(event.key)) return;
		event.preventDefault();
		if (event.key === "Escape") close();
		else save();
	});
	const keyboard = doc.activeElement === button;
	button.replaceWith(bar);
	if (keyboard) input.focus({ preventScroll: true });
}

/* global PaperDiscovery */
var CitationGraph = {
	TAB_TYPE: "citationgraph",          // no "-" allowed: Zotero splits tab types on it
	PALETTE: ["#2563a8", "#b45309", "#0d9488", "#7c3aed", "#be185d", "#4d7c0f", "#c2410c", "#a16207", "#0e7490", "#9333ea", "#dc2626", "#6b7280"],

	id: null,
	version: null,
	rootURI: null,
	_menuIDs: [],
	_paneID: null,
	_prefPaneID: null,
	_tabs: new Map(),
	_windows: new Set(),

	log(msg) {
		Zotero.debug(`Citation Graph: ${msg}`);
	},

	pref(name, fallback) {
		let value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	// ------------------------------------------------------------------ lifecycle
	async startup({ id, version, rootURI }) {
		this.id = id;
		this.version = version;
		this.rootURI = rootURI;
		this._egoFrames = new Set();
		this._onMessage = event => this.handleMessage(event);
		Zotero.CitationGraph = this;                       // reachable from the settings pane
		// Tabs of our type must not be restored from a previous session: Zotero has no restore
		// hook for them and would stop restoring the remaining tabs.
		Zotero.initializationPromise.then(() => this.scrubSessionState()).catch(e => Zotero.logError(e));
		let errors = [];
		let step = async (name, fn) => {
			try {
				await fn();
			}
			catch (e) {
				errors.push(`${name}: ${e && e.message ? e.message : e}`);
				Zotero.logError(e);
			}
		};
		await step("menus", () => this.registerMenus());
		await step("section", () => this.registerSection());
		await step("preferences", () => this.registerPrefPane());
		await step("parallel reader", () => Zotero.Reader.registerEventListener("renderToolbar", ParallelReader.renderToolbar, this.id));
		await step("reader selection", () => Zotero.Reader.registerEventListener("renderTextSelectionPopup", this.renderSelectionPopup, this.id));
		for (let win of Zotero.getMainWindows()) {
			this.onMainWindowLoad(win);
		}
		this.log(`started ${version}${errors.length ? `, errors: ${errors.join("; ")}` : ""}`);
	},

	shutdown() {
		ParallelReader.shutdown();
		Notices.shutdown();
		PaperChat.shutdown();
		for (let [tabID, tab] of this._tabs) {
			this.closeGraph(tabID);
			try {
				tab.win.Zotero_Tabs.close(tabID);
			}
			catch {
				// window already gone
			}
		}
		this._tabs.clear();
		for (const frame of this._egoFrames) this.destroyEgoFrame(frame);
		for (let menuID of this._menuIDs) Zotero.MenuManager.unregisterMenu(menuID);
		this._menuIDs = [];
		if (this._paneID) Zotero.ItemPaneManager.unregisterSection(this._paneID);
		this._paneID = null;
		if (this._prefPaneID) Zotero.PreferencePanes.unregister(this._prefPaneID);
		this._prefPaneID = null;
		for (let win of this._windows) this.onMainWindowUnload(win);
		delete Zotero.CitationGraph;
	},

	onMainWindowLoad(win) {
		if (this._windows.has(win)) return;
		this._windows.add(win);
		try {
			// A live update can leave the previous version's Fluent bundle in the window.
			win.document.querySelector('link[rel="localization"][href="citation-graph.ftl"]')?.remove();
			win.MozXULElement.insertFTLIfNeeded("citation-graph.ftl");
		}
		catch (e) {
			Zotero.logError(e);
		}

		try {
			this.addToolbarButton(win);
			ChatDock.register(win, this);
		}
		catch (e) {
			Zotero.logError(e);
		}

		// Belt and braces for the session-restore problem described in startup()
		try {
			let hooks = win.Zotero_Tabs && win.Zotero_Tabs.tabHooks;
			if (hooks && hooks.restoreState) {
				hooks.restoreState[this.TAB_TYPE] = async () => ({ itemID: null });
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	onMainWindowUnload(win) {
		PaperImport.close(win);
		ChatDock.unregister(win);
		for (let [tabID, tab] of [...this._tabs]) {
			if (tab.win === win) this.closeGraph(tabID);
		}
		win.document?.getElementById("citation-graph-toolbar")?.remove();
		win.document?.querySelector('link[rel="localization"][href="citation-graph.ftl"]')?.remove();
		this._windows.delete(win);
	},

	/** RPC endpoint for the pages: {cg:"call", id, method, args} from one of our iframes → the iframe's current host. */
	_onMessage: null,

	frames() {
		let frames = [...this._tabs.values()].map(t => t.iframe);
		for (const f of this._egoFrames) {
			if (f.isConnected) frames.push(f, f._preview?.frame);
			else this.destroyEgoFrame(f);
		}
		return frames.filter(f => f && f.contentWindow);
	},

	async handleMessage(event) {
		let m = event.data;
		if (!m || typeof m !== "object" || (m.cg !== "call" && m.cg !== "ready")) return;
		let iframe = this.frames().find(f => f._cgWin === event.currentTarget || f.contentWindow === event.currentTarget);
		if (!iframe || event.source !== event.currentTarget) return;
		if (m.cg === "ready") {
			if (iframe._cgHost) this.post(iframe, { cg: "start" });
			return;
		}
		let host = iframe._cgHost;
		let reply = { cgReply: m.id, ok: false };
		try {
			if (!host || !Object.hasOwn(host, m.method) || typeof host[m.method] !== "function") throw new Error(`unknown host method ${m.method}`);
			let result = await host[m.method](...(m.args || []));
			reply = { cgReply: m.id, ok: true, result: result === undefined ? null : result };
		}
		catch (e) {
			reply.error = String((e && e.message) || e);
			Zotero.logError(e);
		}
		this.post(iframe, reply);
	},

	post(iframe, message) {
		try {
			iframe.contentWindow.postMessage(message, "*");
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	scrubSessionState() {
		try {
			let state = Zotero.Session && Zotero.Session.state;
			for (let w of (state && state.windows) || []) {
				if (Array.isArray(w.tabs)) {
					w.tabs = w.tabs.filter(t => !(t.type || "").startsWith(this.TAB_TYPE));
				}
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	// ------------------------------------------------------------------ registration
	addToolbarButton(win) {
		const doc = win.document;
		const spacer = doc.querySelector("#zotero-items-toolbar > spacer");
		if (!spacer || doc.getElementById("citation-graph-toolbar")) return;
		const button = doc.createXULElement("toolbarbutton");
		button.id = "citation-graph-toolbar";
		button.setAttribute("class", "zotero-tb-button");
		button.setAttribute("tooltiptext", "文献图谱");
		button.setAttribute("aria-label", "文献图谱");
		button.style.cssText = 'list-style-image: url("resource://citationgraph/icons/section20.svg"); '
			+ '-moz-context-properties: fill, fill-opacity; fill: light-dark(#2563a8, #83bbff);';
		button.addEventListener("command", () => this.openGraphForSelection(win).catch(e => Zotero.logError(e)));
		spacer.before(button);
	},

	openPaperImport(text = "") {
		return PaperImport.open(Zotero.getMainWindow(), text);
	},

	registerMenus() {
		let icon = this.rootURI + "content/icons/menu16.svg";
		let add = (options) => {
			let id = Zotero.MenuManager.registerMenu(options);
			if (id) this._menuIDs.push(id);
			else this.log(`menu ${options.menuID} was rejected`);
		};
		add({
			menuID: "citation-graph-tools",
			pluginID: this.id,
			target: "main/menubar/tools",
			menus: [{
				menuType: "submenu",
				l10nID: "citation-graph-tools-submenu",
				icon,
				menus: [
					{ menuType: "menuitem", l10nID: "citation-graph-menu-import", onCommand: () => this.openPaperImport() },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-selection", onCommand: () => this.openGraphForSelection() },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-items", onCommand: (ev, ctx) => this.openGraph(this.scopeForItems(ctx.items)) },
					{ menuType: "separator" },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-preferences", onCommand: () => this.openPreferences() }
				]
			}]
		});
		add({
			menuID: "citation-graph-collection",
			pluginID: this.id,
			target: "main/library/collection",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-collection-open", icon, onCommand: (ev, ctx) => this.openGraph(this.scopeForRows(ctx.collectionTreeRows)) }
			]
		});
		add({
			menuID: "citation-graph-item",
			pluginID: this.id,
			target: "main/library/item",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-item-open", icon, onCommand: (ev, ctx) => this.openGraph(this.scopeForItems(ctx.items)) }
			]
		});
	},

	registerSection() {
		this._paneID = Zotero.ItemPaneManager.registerSection({
			paneID: "citation-graph",
			pluginID: this.id,
			header: { l10nID: "citation-graph-section-header", icon: this.rootURI + "content/icons/section16.svg" },
			sidenav: { l10nID: "citation-graph-section-sidenav", icon: this.rootURI + "content/icons/section20.svg" },
			sectionButtons: [
				{
					type: "cg-open",
					icon: this.rootURI + "content/icons/open16.svg",
					l10nID: "citation-graph-section-button-open",
					onClick: ({ item }) => this.openGraphForItem(item)
				}
			],
			onItemChange: ({ item, setEnabled }) => {
				setEnabled(!!item && item.isRegularItem());
			},
			onRender: ({ body, doc }) => {
				this.ensureEgoFrame(body, doc);
			},
			onDestroy: ({ body }) => {
				const frame = body.querySelector("browser.citation-graph-ego");
				if (frame) this.destroyEgoFrame(frame);
			},
			onAsyncRender: async ({ body, item }) => {
				if (item && item.isRegularItem()) await this.renderEgo(body, item);
			}
		});
		if (!this._paneID) this.log("item pane section was rejected");
	},

	async registerPrefPane() {
		try {
			this._prefPaneID = await Zotero.PreferencePanes.register({
				pluginID: this.id,
				src: this.rootURI + "content/preferences.xhtml",
				scripts: ["content/reading.js", "content/preferences.js"].map(path => this.rootURI + path),
				image: this.rootURI + "content/icons/section20.svg",
				label: "文献工作台"
			});
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	openPreferences() {
		Zotero.Utilities.Internal.openPreferences(this._prefPaneID, {});
	},

	// ------------------------------------------------------------------ scopes
	/** A scope names the set of items a graph is built from. */
	scopeForRows(rows) {
		let row = rows && rows[0];
		if (row?.isSearch?.()) return { type: "search", id: row.ref.id };
		if (row?.isCollection?.()) {
			return { type: "collection", id: row.ref.id };
		}
		let libraryID = row && row.ref ? row.ref.libraryID : Zotero.Libraries.userLibraryID;
		return { type: "library", libraryID };
	},

	scopeForItems(items) {
		items = (items || []).filter(it => it.isRegularItem());
		if (!items.length) return null;
		return { type: "items", libraryID: items[0].libraryID, itemIDs: items.map(it => it.id) };
	},

	scopeForSelection(zp = Zotero.getActiveZoteroPane()) {
		let search = zp.getSelectedSavedSearch?.();
		if (search) return { type: "search", id: search.id };
		let coll = zp.getSelectedCollection();
		if (coll) return { type: "collection", id: coll.id };
		return { type: "library", libraryID: zp.getSelectedLibraryID() };
	},

	descendantItemIDs(collection, out = new Set()) {
		for (let id of collection.getChildItems(true, false)) out.add(id);
		for (let child of collection.getChildCollections()) this.descendantItemIDs(child, out);
		return out;
	},

	regular(items) {
		return items.filter(it => it && it.isRegularItem() && !it.deleted);
	},

	scopeInfo(scope) {
		switch (scope.type) {
			case "search": {
				const search = Zotero.Searches.get(scope.id);
				if (!search || search.deleted) throw new Error("该分类已被删除，请切换分类");
				return { name: this.searchLabel(search.name), libraryID: search.libraryID, search };
			}
			case "collection": {
				const coll = Zotero.Collections.get(scope.id);
				if (!coll) throw new Error(`找不到分类（编号 ${scope.id}）`);
				return { name: coll.name, libraryID: coll.libraryID, coll };
			}
			case "library":
				return { name: Zotero.Libraries.get(scope.libraryID).name, libraryID: scope.libraryID };
			case "items":
				return { name: "选中的文献", libraryID: scope.libraryID };
			default:
				throw new Error("无法识别所选的文献范围");
		}
	},

	// Preserve Zotero's item order independently of alphabetical colour priority.
	groupItems(items, collections, fallback, compact = false) {
		const groupOf = new Map(), names = [];
		const remaining = compact && new Set(items.map(item => item.id));
		for (const [collection, ids] of collections.sort(([a], [b]) => a.name.localeCompare(b.name))) {
			if (compact && !remaining.size) break;
			let used = false;
			for (const id of ids || this.descendantItemIDs(collection)) {
				if (compact ? !remaining.delete(id) : groupOf.has(id)) continue;
				groupOf.set(id, collection.name);
				used = true;
			}
			if (!compact || (used && !names.includes(collection.name))) names.push(collection.name);
		}
		for (const { id } of items) if (!groupOf.has(id)) groupOf.set(id, fallback);
		if (items.some(item => groupOf.get(item.id) === fallback)) names.push(fallback);
		const groups = names.map((name, i) => ({ name, color: this.PALETTE[i % this.PALETTE.length] }));
		return { groupOf, groups };
	},

	async collectScope(scope) {
		const { name, libraryID, search, coll } = this.scopeInfo(scope);
		let items, collections = [];
		if (search) {
			const ids = await search.search();
			items = ids.length ? this.regular(await Zotero.Items.getAsync(ids)).filter(item => item.libraryID === libraryID) : [];
		}
		else if (coll) {
			const ids = new Set(coll.getChildItems(true, false));
			for (const child of coll.getChildCollections()) {
				const descendants = this.descendantItemIDs(child);
				collections.push([child, descendants]);
				for (const id of descendants) ids.add(id);
			}
			items = this.regular(Zotero.Items.get([...ids]));
		}
		else {
			items = this.regular(scope.type === "library"
				? await Zotero.Items.getAll(libraryID, true, false)
				: Zotero.Items.get(scope.itemIDs));
			collections = Zotero.Collections.getByLibrary(libraryID).map(c => [c]);
		}
		const grouping = this.groupItems(items, collections, search || coll ? name : "未归入文件夹");
		await Zotero.Items.loadDataTypes(items);
		return { items, ...grouping, name, libraryID };
	},

	// ------------------------------------------------------------------ graph data
	noteText(html) {
		return String(html || "")
			.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
			.replace(/<\/(p|div|h\d|li|tr|br)>/gi, "\n")
			.replace(/<br\s*\/?>/gi, "\n")
			.replace(/<[^>]+>/g, "")
			.replace(/&(?:#(?:x[\da-f]+|\d+)|[a-z][a-z\d]+);/gi, entity => noteEntities[entity] ?? Zotero.Utilities.unescapeHTML(entity))
			.replace(/\n\s*\n+/g, "\n").trim();
	},

	// Only replace a single text run. Never reserialize the rest of a rich-text note.
	summaryRange(html, summary) {
		let line = "";
		for (const match of html.matchAll(/<!--[^]*?-->|<(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<\r\n]+|[\r\n]+/gy)) {
			const token = match[0];
			if (/^[\r\n]|^<\/?(?:p|div|h\d|li|tr|br)\b/i.test(token)) {
				line = "";
				continue;
			}
			if (token.startsWith("<")) {
				if (!/^<\/?(?:strong|b|em|i|u|s|sub|sup)>$/i.test(token)) line = null;
				continue;
			}
			if (line === null) continue;
			line += token;
			const body = line.match(/^(?:[ \t]|&nbsp;)*(?:摘要|abstract)(?:[ \t]|&nbsp;)*[:：](?:[ \t]|&nbsp;)*(.*?)(?:[ \t]|&nbsp;)*$/i)?.[1];
			if (!body) continue;
			if (!token.includes(body) || this.noteText(body) !== summary) return;
			const start = match.index + token.lastIndexOf(body);
			const end = start + body.length;
			const marker = summary === "_" ? "+" : "_";
			const marked = html.slice(0, start) + marker + html.slice(end);
			if (this.noteText(marked).match(summaryPattern)?.[1].trim() === marker) return { start, end };
			return;
		}
	},

	noteData(item) {
		const data = { notes: [], noteSummary: "" };
		for (const id of item.getNotes()) {
			const note = Zotero.Items.get(id);
			if (!note) continue;
			const html = note.getNote();
			const text = this.noteText(html);
			data.notes.push(text);
			if (data.noteSummary) continue;
			data.noteSummary = text.match(summaryPattern)?.[1].trim() || "";
			if (!data.noteSummary || !note.isEditable?.() || note.deleted || note.parentID !== item.id) continue;
			const range = this.summaryRange(html, data.noteSummary);
			if (!range) continue;
			data.summarySource = note.key;
			data[noteSource] = { id, html, ...range };
		}
		return data;
	},

	async saveNoteSummary(node, libraryID, key, previous, value) {
		const source = node?.[noteSource];
		if (!source || !key || key !== node.summarySource || previous !== node.noteSummary) {
			throw Error("笔记摘要已变化，请刷新后重试");
		}
		const text = typeof value === "string" ? value.trim().replace(/[\r\n\u2028\u2029]+/g, " ") : "";
		if (!text) throw Error("笔记摘要不能为空");
		const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
		const updated = source.html.slice(0, source.start) + escaped + source.html.slice(source.end);
		let pending, item;
		try {
			await Zotero.DB.executeTransaction(async () => {
				item = Zotero.Items.get(Number(node.id));
				const note = Zotero.Items.get(source.id);
				if (!item || item.deleted || !item.isRegularItem() || item.key !== node.key || item.libraryID !== libraryID
					|| !note || !note.isNote() || note.deleted || note.key !== key || note.libraryID !== libraryID
					|| note.parentID !== item.id || !item.getNotes().includes(source.id)) {
					throw Error("来源笔记已不可用，请刷新后重试");
				}
				if (!note.isEditable()) throw Error("来源笔记为只读");
				if (note.hasChanged() || note.getNote() !== source.html || this.noteData(item).summarySource !== key) {
					throw Error("来源笔记已变化，请刷新后重试");
				}
				if (Zotero.Notes?._editorInstances?.some(editor => editor.itemID === note.id)) {
					throw Error("请先关闭 Zotero 中打开的来源笔记，再保存摘要");
				}
				note.setNote(updated);
				pending = { note, html: note.getNote() };
				if (pending.html !== updated) throw Error("笔记摘要包含无法保存的字符");
				await note.save({ skipSelect: true });
			});
		}
		catch (error) {
			if (pending && pending.note.getNote() === pending.html) await pending.note.reload(["note"], true);
			throw error;
		}
		const data = this.noteData(item);
		Object.assign(node, data);
		return { notes: data.notes, noteSummary: data.noteSummary, summarySource: data.summarySource };
	},

	readingConfig() {
		const raw = this.pref("readingRules", "");
		if (raw) {
			try {
				return CGReading.validate(JSON.parse(raw));
			}
			catch (error) {
				Zotero.logError(error);
			}
		}
		return CGReading.defaults();
	},

	nodeOf(item, group, config) {
		let primary = null;
		try {
			primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
		}
		catch {
			primary = null;
		}
		let creators = item.getCreators();
		let authors = creators.filter(c => primary === null || c.creatorTypeID === primary);
		if (!authors.length) authors = creators;
		let names = authors.map(c => c.fieldMode === 1 ? c.lastName : [c.lastName, c.firstName].filter(Boolean).join(", "));
		const abstract = this.reflowAbstract((item.getField("abstractNote") || "").replace(/^Abstract[ \t]*\r?\n/i, ""));
		let venue = "";
		for (let field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "publisher"]) {
			try {
				venue = item.getField(field);
			}
			catch {
				venue = "";
			}
			if (venue) break;
		}
		return {
			id: String(item.id),
			key: item.key,
			libraryID: item.libraryID,
			title: item.getField("title") || "",
			shortTitle: item.getField("shortTitle") || "",
			journalAbbreviation: item.getField("journalAbbreviation") || "",
			conferenceName: item.getField("conferenceName") || "",
			authors: names,
			tags: item.getTags().map(t => t.tag),
			itemType: Zotero.ItemTypes?.getName(item.itemTypeID) || item.itemType || "",
			first_author: names.length ? names[0].split(",")[0].trim() : "",
			year: CitationGraphResolver.yearOf(item),
			venue,
			url: item.getField("url") || "",
			abstract,
			...this.noteData(item),
			reading: CGReading.resolve(config, item, Zotero),
			group
		};
	},

	reflowAbstract(body, source = "") {
		const lower = source.toLowerCase();
		const words = new Set(lower.match(/[a-z]+/g));
		const interior = new Set(lower.match(/(?<!\n)\b[a-z]+\b(?!\r?\n)/g));
		const names = new Set(Array.from(body.matchAll(/(?<=[a-z]\s)([A-Z][a-z]{3,}),\s+an? /g), match => match[1]));
		// Zotero's index can lose both the hyphen and the space at a PDF line break.
		return body.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/).map(paragraph => {
			let text = paragraph.replace(/\u00ad[ \t]*\n?/g, "")
				.replace(/\b([a-z]+)(-?)[ \t]*\n[ \t]*(?=([a-z]+))/gi, (match, left, hyphen, right) => {
					const word = (left + right).toLowerCase();
					const attested = words.has(word) || (word.endsWith("ies") && words.has(word.slice(0, -1) + "d"));
					if (attested && left.length > 1 && right.length > 1 && !(interior.has(left.toLowerCase()) && interior.has(right.toLowerCase()))) return left;
					return left + (hyphen || " ");
				})
				.replace(/(?<=\p{Script=Han})\s*\n\s*(?=\p{Script=Han})/gu, "")
				.replace(/\s+/g, " ").trim();
			if (!source) return text;
			// A change of typeface may erase spaces around a system name.
			text = text.replace(/\b([a-z]*)([A-Z][a-z]{2,})\b/g, (token, before, name) => {
				for (const stem of names) {
					if (name.startsWith(stem) && (name === stem || name.length >= stem.length + 2)) return [before, stem, name.slice(stem.length)].filter(Boolean).join(" ");
				}
				return token;
			});
			return text.replace(/https?:\/\/\S+|([,;]|[a-z]{2,}\.)(?=[A-Z][a-z])/g,
				(match, boundary) => boundary ? match + " " : match);
		}).join("\n\n");
	},

	indexedAbstract(text) {
		// PDFWorker can return a page as one line, including section headings.
		if (!text.trim().includes("\n")) {
			text = text.replace(/\s+(?=(?:Abstract|ABSTRACT)\b|摘\s*要[：:])/, "\n")
				.replace(/(?<=[.。!?])\s+(?=(?:[I1]\.?\s+)?i\s*ntroduction\b|index terms\b|key[ -]?words\b|关键词|引言)/i, "\n");
		}
		const heading = /^[^\S\r\n]*(?:abstract\b|【?摘[^\S\r\n]*要】?)[ \t\u3000]*[—–.:：-]?/im.exec(text);
		if (!heading || heading.index > 4000) return "";
		const body = text.slice(heading.index + heading[0].length)
			.replace(/([.!?])\s+(?=Index Terms\b|Keywords\b|CCS Concepts\b)/gi, "$1\n");
		const firstSection = body.search(/^1\.?[ \t]+[A-Z][A-Za-z-]*(?:[ \t]+[A-Z][A-Za-z-]*){2,}[ \t]*$/m);
		const marker = body.search(/^[^\S\r\n]*(?:\d+\s*\fContents\b|index terms\b|key[ -]?words\b|ccs concepts\b|(?:\d{4} )?acm subject class|【?关\s*键\s*词|(?:[I1][.、]?\s*)?(?:i[ \t]*ntroduction\b|motivation\b|引\s*言|绪\s*论))|(?<=[.。])\s+(?=关键词[：:\s])/im);
		const end = [marker, firstSection].filter(index => index >= 0).sort((a, b) => a - b)[0] ?? -1;
		if (end <= 0 || end > 6000) return "";
		// In two-column PDFs, the publication footnote can interrupt the abstract.
		const excerpt = body.slice(0, end).replace(/^(?:Manuscript received |Received \d)[\s\S]*?Digital Object Identifier 10\.\S+[ \t]*\r?\n?/im, "");
		return this.reflowAbstract(excerpt, text);
	},

	async pdfAbstract(item) {
		if (!Zotero.FullText?.getItemCacheFile) return "";
		for (const attachment of await item.getBestAttachments()) {
			if (!attachment.isPDFAttachment()) continue;
			let text;
			try {
				const file = Zotero.FullText.getItemCacheFile(attachment);
				text = await Zotero.File.getContentsAsync(file.path, "utf-8", 16384);
			}
			catch {
				// Unindexed and remote-only PDFs can have no local text cache.
			}
			if (!text && Zotero.PDFWorker?.getFullText && await attachment.fileExists()) {
				text = (await Zotero.PDFWorker.getFullText(attachment.id, 1)).text;
			}
			const abstract = this.indexedAbstract(text || "");
			if (abstract) return abstract;
		}
		return "";
	},

	async fillAbstracts(nodes, items) {
		// Bound concurrent attachment lookups even when opening an entire library.
		for (let i = 0; i < nodes.length; i += 8) {
			await Promise.all(nodes.slice(i, i + 8).map(async (node, offset) => {
				if (node.abstract?.trim()) return;
				try {
					node.pdfAbstract = await this.pdfAbstract(items[i + offset]);
				}
				catch (error) {
					Zotero.logError(error);
				}
			}));
		}
	},

	async graphData(items, { groupOf, groups }, edges, metadata) {
		const config = this.readingConfig();
		const nodes = items.map(item => this.nodeOf(item, groupOf.get(item.id), config));
		await this.fillAbstracts(nodes, items);
		return { ...metadata, generated: new Date().toISOString(), groups, nodes, edges };
	},

	async buildGraph(scope) {
		const data = await this.collectScope(scope);
		const { items, name, libraryID } = data;
		return this.graphData(items, data, CitationGraphResolver.buildEdges(items), { mode: "full", name, scope, libraryID });
	},

	async buildEgoGraph(item) {
		const { libraryID } = item;
		const focus = String(item.id);
		const pool = this.regular(await Zotero.Items.getAll(libraryID, true, false));
		if (!pool.some(it => it.id === item.id)) pool.push(item);
		await Zotero.Items.loadDataTypes(pool);
		const edges = CitationGraphResolver.buildEdges(pool, item.id);
		const ids = new Set([focus]);
		for (const edge of edges) {
			ids.add(edge.source);
			ids.add(edge.target);
		}
		const byID = new Map(pool.map(it => [String(it.id), it]));
		const items = [...ids].map(id => byID.get(id));
		const collections = Zotero.Collections.getByLibrary(libraryID).map(c => [c]);
		const grouping = this.groupItems(items, collections, "未归入文件夹", true);
		return this.graphData(items, grouping, edges, { mode: "ego", focus, libraryID });
	},

	// ------------------------------------------------------------------ the graph tab
	async openGraphForSelection(win = Zotero.getMainWindow()) {
		return this.selectGraph(this.scopeForSelection(win.ZoteroPane), win);
	},

	async selectGraph(scope, win, focusID) {
		for (const [id, tab] of this._tabs) {
			const current = tab.host.scope;
			if (tab.win === win && current.type === scope.type
				&& current.id === scope.id && current.libraryID === scope.libraryID) {
				await win.Zotero_Tabs.select(id);
				if (focusID) {
					await tab.ready;
					this.post(tab.iframe, { cg: "focus", focusID });
				}
				return;
			}
		}
		return this.openGraph(scope, win, focusID);
	},

	async openGraphForItem(item) {
		const win = Zotero.getMainWindow();
		const pane = win.ZoteroPane;
		const scope = pane.getSelectedLibraryID() === item.libraryID
			? this.scopeForSelection(pane) : { type: "library", libraryID: item.libraryID };
		return this.selectGraph(scope, win, String(item.id));
	},

	closeGraph(tabID) {
		this._tabs.get(tabID)?.host.cancelDiscovery();
		this._tabs.delete(tabID);
	},

	async openGraph(scope, win = Zotero.getMainWindow(), focusID) {
		if (!scope) return;
		let doc = win.document;
		const { name, libraryID } = this.scopeInfo(scope);
		let tab = win.Zotero_Tabs.add({
			type: this.TAB_TYPE,
			title: `文献图谱 · ${name}`,
			data: {},
			select: true,
			onClose: () => this.closeGraph(tab.id)
		});
		let iframe = this.createFrame(doc, "full");
		iframe.setAttribute("flex", "1");
		tab.container.appendChild(iframe);
		let host = this.makeHost({ scope, libraryID, rename: name => win.Zotero_Tabs.rename(tab.id, `文献图谱 · ${name}`) });
		const ready = this.whenLoaded(iframe).then(() => this.attachHost(iframe, host));
		this._tabs.set(tab.id, { win, iframe, host, ready });
		if (focusID) {
			await ready;
			this.post(iframe, { cg: "focus", focusID });
		}
	},

	/** A content <browser> showing one of our pages, like Zotero's reader and feed-abstract views. */
	createFrame(doc, mode) {
		let browser = doc.createXULElement("browser");     // same attributes as Zotero's reader: in-process content
		browser.setAttribute("type", "content");
		browser.setAttribute("transparent", "true");
		browser.setAttribute("src", `resource://citationgraph/graph.html?v=${this.version}#${mode}`);
		return browser;
	},

	/** Wait for the content document or cancellation by its owner. */
	whenLoaded(frame, signal) {
		return new Promise(resolve => {
			if (signal?.aborted) return resolve();
			let timer, tries = 0;
			const finish = () => {
				clearTimeout(timer);
				frame.removeEventListener("load", onLoad, true);
				signal?.removeEventListener("abort", finish);
				resolve();
			};
			const onLoad = event => {
				if (event.target === frame.contentDocument) finish();
			};
			const poll = () => {
				const doc = frame.contentDocument;
				if (doc && doc.readyState === "complete" && /citationgraph/.test(doc.documentURI || "")) return finish();
				if (++tries < 100) timer = setTimeout(poll, 100);
			};
			frame.addEventListener("load", onLoad, true);
			signal?.addEventListener("abort", finish, { once: true });
			timer = setTimeout(poll, 100);
		});
	},

	attachHost(frame, host) {
		frame._cgHost = host;
		let cw = frame.contentWindow;
		if (cw && frame._cgWin !== cw) {
			cw.addEventListener("message", this._onMessage);
			frame._cgWin = cw;
		}
		this.post(frame, { cg: "start" });
	},

	searchLabel(name) {
		if (/^recent(?:ly)? modified$/i.test(name)) return "最近修改";
		if (/^(?:recent(?:ly)?|rencent) added$/i.test(name)) return "最近添加";
		return name;
	},

	async scopeOptions(libraryID, original) {
		let choices = [{ key: "library", name: Zotero.Libraries.get(libraryID).name, scope: { type: "library", libraryID } }];
		if (original.type === "items") choices.push({ key: "items", name: "选中的文献", scope: original });
		for (let search of await Zotero.Searches.getAll(libraryID)) {
			if (!search.deleted) choices.push({ key: "search:" + search.id, name: this.searchLabel(search.name), scope: { type: "search", id: search.id } });
		}
		let add = (collections, prefix) => {
			for (let c of collections) {
				if (c.deleted) continue;
				let name = prefix + c.name;
				choices.push({ key: "collection:" + c.id, name, scope: { type: "collection", id: c.id } });
				add(c.getChildCollections(), name + " / ");
			}
		};
		add(Zotero.Collections.getByLibrary(libraryID), "");
		return choices;
	},

	renderSelectionPopup({ reader, doc, params, append }) {
		const itemID = reader.itemID;
		const attachment = itemID && Zotero.Items.get(itemID);
		if (!attachment || attachment.deleted || !attachment.isPDFAttachment()) return;
		const selection = params?.annotation?.text?.trim();
		if (!selection) return;
		ParallelReader.selection({ reader, doc, params, append });
		const button = doc.createElement("button");
		button.type = "button";
		button.textContent = "询问 Codex";
		button.title = "就选中文字提问";
		button.className = "toolbar-button wide-button";
		button.setAttribute("data-tabstop", "1");
		button.style.width = "100%";
		button.style.gap = "5px";

		const svgNS = "http://www.w3.org/2000/svg";
		const icon = doc.createElementNS(svgNS, "svg");
		icon.setAttribute("aria-hidden", "true");
		icon.setAttribute("viewBox", "0 0 24 24");
		icon.setAttribute("width", "15");
		icon.setAttribute("height", "15");
		const path = doc.createElementNS(svgNS, "path");
		path.setAttribute("fill", "none");
		path.setAttribute("stroke", "currentColor");
		path.setAttribute("stroke-width", "2");
		path.setAttribute("stroke-linecap", "round");
		path.setAttribute("stroke-linejoin", "round");
		path.setAttribute("d", "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z M7 11h10 M7 15h6 M7 7h8");
		icon.append(path);
		button.prepend(icon);
		button.addEventListener("click", () => {
			const win = Zotero.getMainWindow();
			const position = selectionPosition(params.annotation.position);
			const panel = () => PaperChat.windows?.get(itemID) || (PaperChat.panel?.attachment.id === itemID ? PaperChat.panel : null);
			const original = panel();
			const session = original?.active;
			const current = () => !win.closed && !doc.defaultView?.closed && reader.itemID === itemID;
			async function add(comment, bar) {
				try {
					const available = !attachment.deleted && await attachment.fileExists();
					if (!current() || (bar && !bar.isConnected)) return;
					if (!available || attachment.deleted) {
						Notices.show(doc.defaultView || win, "本地未找到这篇论文的 PDF。");
						return;
					}
					if (panel() !== original || original?.active !== session) {
						Notices.show(doc.defaultView || win, "问答已切换，请重新选择原文。");
						return true;
					}
					const quote = position ? { kind: "pdf", text: selection, comment, position } : selection;
					const view = bar && reader._internalReader?._lastView;
					const added = await PaperChat.open(win, attachment, quote);
					if (added && bar?.isConnected && current()) view?.clearSelection?.();
					return added;
				}
				catch (error) {
					if (!current()) return;
					Zotero.logError(error);
					Notices.show(doc.defaultView || win, "无法打开 Codex 论文问答。");
				}
			}
			if (!position) return add("");
			editSelection(doc, button, add);
		});
		append(button);
	},

	async localPDF(item) {
		if (!item || item.deleted) return null;
		const attachments = item.isRegularItem() ? await item.getBestAttachments() : [item];
		for (const pdf of attachments) {
			if (!pdf.deleted && pdf.isPDFAttachment() && await pdf.fileExists()) return pdf;
		}
		return null;
	},

	async openPDF(itemID, paperIDs, libraryID, chat = false) {
		if (!paperIDs.has(itemID)) return false;
		const item = await Zotero.Items.getAsync(Number(itemID));
		if (!item || item.deleted || item.libraryID !== libraryID || !item.isRegularItem()) return false;
		const attachment = await this.localPDF(item);
		if (!attachment) return false;
		if (chat) await PaperChat.open(Zotero.getMainWindow(), attachment, "");
		else await Zotero.Reader.open(attachment.id);
		return true;
	},

	async findImportedFiles(items) {
		const library = Zotero.Libraries.get(items[0]?.libraryID);
		if (!library?.editable || !library.filesEditable) throw Error("当前文库不允许添加附件。");
		const candidates = items.filter(item => !item.deleted && item.libraryID === library.libraryID
			&& item.isRegularItem() && Zotero.Attachments.canFindFileForItem(item));
		if (!candidates.length) return false;
		await Zotero.Attachments.addAvailableFiles(candidates);
		return true;
	},

	readImported(win, items) {
		const current = () => !win.closed && items.every(item =>
			!item.deleted && item.isRegularItem() && item.libraryID === items[0].libraryID);
		return this.openResearch(win, "imported", items, current);
	},

	async openResearch(win, mode, items, current) {
		const ids = items.map(item => item.id);
		const prompts = {
			imported: ids.length === 1
				? "精读这篇论文，说明研究问题、方法、实验和局限，注明原文出处。"
				: "逐篇核对研究问题、方法、数据集、基线和结果，给出可查的原文出处。缺少全文或证据的项目请单独标明。",
			compare: "请用表格逐篇对比研究问题、关键方法、实验设置、主要结果和局限，注明原文依据。",
			related: "按发表年份梳理早于、同期和晚于当前论文的关联文献，年份未知的单列。比较研究问题、方法与结论，注明原文依据，不要从年份推断引用关系。",
			scope: "请梳理这些文献的主要研究方向、代表性方法、分歧和研究空白，注明原文依据。"
		};
		if (!Object.hasOwn(prompts, mode) || !ids.length || (mode === "compare" && ids.length < 2) || !current()) return false;
		for (const item of items) {
			const pdf = await this.localPDF(item);
			if (!current()) return false;
			if (!pdf) continue;
			const seed = mode === "related" ? { related: true } : { ids };
			return PaperChat.open(win, pdf, "", { ...seed, prompt: prompts[mode] });
		}
		if (mode === "compare" && items.some(item => item.getField("abstractNote")?.trim())) {
			return PaperChat.open(win, items[0], "", {
				ids,
				prompt: "仅根据摘要逐篇对比研究问题、方法和结果，说明缺失的信息及哪些需要查阅全文。"
			});
		}
		return false;
	},

	annotationActions(currentPapers, libraryID) {
		const active = item => item && !item.deleted && item.libraryID === libraryID;
		function inScope(note, papers) {
			if (!active(note) || !note.isAnnotation()) return false;
			const pdf = note.parentItem;
			if (!active(pdf) || !pdf.isPDFAttachment()) return false;
			const paper = pdf.parentItem;
			return active(paper) && paper.isRegularItem() && papers.has(String(paper.id));
		}
		function colors(json) {
			if (typeof json !== "string" || json.length > 16384) throw Error("颜色设置无效");
			const values = JSON.parse(json);
			if (!values || typeof values !== "object" || Array.isArray(values)
				|| Object.entries(values).some(([key, name]) => !/^#[0-9a-f]{6}$/.test(key)
					|| typeof name !== "string" || name.length > 50)) throw Error("颜色设置无效");
			return JSON.stringify(values);
		}
		return {
			async getAnnotations(paperID) {
				const papers = currentPapers();
				if (paperID !== undefined && !papers.has(paperID)) return "[]";
				const ids = paperID === undefined ? [...papers.keys()] : [paperID];
				if (!ids.length) return "[]";
				const items = await Zotero.Items.getAsync(ids.map(Number));
				const attachments = items.filter(item => active(item) && item.isRegularItem()).flatMap(item => item.getAttachments());
				if (!attachments.length) return "[]";
				const pdfs = (await Zotero.Items.getAsync(attachments)).filter(pdf => active(pdf) && pdf.isPDFAttachment());
				await Zotero.Items.loadDataTypes(pdfs, ["childItems"]);
				const annotations = pdfs.flatMap(pdf => pdf.getAnnotations(false, true));
				if (!annotations.length) return "[]";
				const notes = await Zotero.Items.getAsync(annotations);
				await Zotero.Items.loadDataTypes(notes, ["annotation", "tags"]);
				if (papers !== currentPapers()) return "[]";
				return JSON.stringify(notes.filter(note => inScope(note, papers)
					&& (paperID === undefined || String(note.parentItem.parentID) === paperID)).map(note => ({
					id: String(note.id), paperID: String(note.parentItem.parentID),
					type: note.annotationType, color: (note.annotationColor || "").toLowerCase(),
					text: note.annotationText || "", comment: note.annotationComment || "",
					pageLabel: note.annotationPageLabel || "", tags: note.getTags().map(tag => tag.tag)
				})));
			},
			async openAnnotation(id) {
				if (typeof id !== "string" || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return false;
				const note = await Zotero.Items.getAsync(Number(id));
				if (!inScope(note, currentPapers())) return false;
				const pdf = note.parentItem;
				if (!await pdf.fileExists() || !inScope(note, currentPapers()) || pdf.id !== note.parentID) return false;
				await Zotero.Reader.open(pdf.id, { annotationID: note.key });
				return true;
			},
			getAnnotationColors: () => {
				try { return colors(this.pref("annotationColors", "{}")); }
				catch { return "{}"; }
			},
			saveAnnotationColors(json) {
				Zotero.Prefs.set("citationgraph.annotationColors", colors(json));
				return true;
			}
		};
	},

	makeHost({ scope, libraryID, rename }) {
		let self = this;
		const original = scope;
		let papers = new Map();
		let chatItemID = null, discovery;
		async function graph(key) {
			let choices = await self.scopeOptions(libraryID, original);
			let next = scope;
			if (key) {
				let choice = choices.find(option => option.key === key);
				if (!choice) throw new Error("此分类不可用，请刷新");
				next = choice.scope;
			}
			let data = await self.buildGraph(next);
			if (key) {
				scope = next;
				await rename(data.name);
			}
			discovery?.cancel();
			papers = new Map(data.nodes.map(node => [node.id, node]));
			data.display = self.pref("display", "{}");
			data.choices = choices.map(({ key, name }) => ({ key, name }));
			data.current = next.id ? next.type + ":" + next.id : next.type;
			return JSON.stringify(data);
		}
		return {
			mode: "full",
			version: this.version,
			get scope() { return scope; },
			getGraph: graph,
			cancelDiscovery: () => discovery?.cancel(),
			discover(kind, value) {
				discovery ??= PaperDiscovery.session();
				return discovery(papers, kind, value);
			},
			...this.annotationActions(() => papers, libraryID),
			get chatItemID() { return papers.has(chatItemID) ? chatItemID : null; },
			focusChatItem(id) {
				const next = papers.has(id) ? id : null;
				if (next === chatItemID) return;
				chatItemID = next;
				const win = PaperChat.panel?.frame.ownerGlobal;
				if (!PaperChat.panel?.floating && win && self._tabs.get(win.Zotero_Tabs.selectedID)?.host === this) PaperChat.panel?.close();
			},
			openPDF: id => self.openPDF(id, papers, libraryID),
			openChat: id => self.openPDF(id, papers, libraryID, true),
			async openResearch(mode, selection) {
				const win = Zotero.getMainWindow();
				const snapshot = papers;
				const focus = this.chatItemID;
				const current = () => !win.closed && papers === snapshot && self._tabs.get(win.Zotero_Tabs.selectedID)?.host === this
					&& (mode !== "related" || focus === this.chatItemID);
				if (!current()) return null;
				let ids;
				if (mode === "scope") ids = [...papers.keys()];
				else if (mode === "related") ids = [focus];
				else if (mode === "compare" && Array.isArray(selection)) ids = [...new Set(selection)];
				else return false;
				if (!ids.length || ids.some(id => !papers.has(id))) return false;
				try {
					const items = self.regular(await Zotero.Items.getAsync(ids.map(Number)));
					if (!current()) return null;
					if (items.length !== ids.length || items.some(item => item.libraryID !== libraryID)) return false;
					const opened = await self.openResearch(win, mode, items, current);
					return current() ? opened : null;
				}
				catch (error) {
					if (!current()) return null;
					throw error;
				}
			},
			saveNoteSummary: (id, ...args) => self.saveNoteSummary(papers.get(id), libraryID, ...args),
			saveDisplay(changes) {
				let saved;
				try {
					saved = JSON.parse(self.pref("display", "{}"));
				}
				catch {
					saved = {};
				}
				Zotero.Prefs.set("citationgraph.display", JSON.stringify({ ...saved, ...changes }));
			},
			getLayout(key) {
				return self._layout?.key === key ? self._layout.positions : null;
			},
			saveLayout(key, positions) {
				self._layout = { key, positions };
			},
			selectItem(itemID) {
				return self.selectItem(parseInt(itemID));
			},
			setHeight() {},
			log(msg) {
				self.log(`page: ${msg}`);
			}
		};
	},

	async selectItem(itemID) {
		let win = Zotero.getMainWindow();
		win.Zotero_Tabs.select("zotero-pane");
		await win.ZoteroPane.selectItem(itemID);
	},

	// ------------------------------------------------------------------ the item-pane section
	ensureEgoFrame(body, doc) {
		let iframe = body.querySelector("browser.citation-graph-ego");
		if (iframe) return iframe;
		iframe = this.createFrame(doc, "ego");
		iframe.className = "citation-graph-ego";
		iframe.style.cssText = `display:block; width:100%; height:${parseInt(this.pref("egoHeight", 260))}px; border:0; background:transparent;`;
		body.appendChild(iframe);
		iframe._cgReady = this.whenLoaded(iframe);
		this._egoFrames.add(iframe);
		const section = body.closest("item-pane-custom-section");
		if (section?.parentElement?.classList.contains("zotero-view-item")) {
			iframe._stopSizing = this.fitEgoFrame(iframe, section);
		}
		return iframe;
	},

	destroyEgoFrame(frame) {
		if (!this._egoFrames.delete(frame)) return;
		frame._stopSizing?.();
		frame._preview?.destroy();
	},

	fitEgoFrame(frame, section) {
		const viewport = section.parentElement;
		// Zotero reserves space below the last pane to align its heading at the top.
		// Scroll back over that space without changing pane order or pin preferences.
		const align = (resized = false) => {
			if (section.nextElementSibling || !frame.clientHeight) return;
			const area = viewport.getBoundingClientRect();
			const box = section.getBoundingClientRect();
			const delta = box.bottom - area.bottom;
			if (box.top >= area.bottom || Math.abs(delta) <= 1) return;
			if (delta > 0) {
				// A pinned list can grow after Zotero has already positioned the old content.
				if (!resized || section.closest("item-details")?.pinnedPane !== section.dataset.pane) return;
			}
			else if (!resized && box.top > area.top + 1) return;
			viewport.scrollBy({ top: delta, behavior: "instant" });
		};
		const observer = new frame.ownerGlobal.ResizeObserver(() => {
			if (!frame.clientHeight || !viewport.clientHeight) return;
			const overhead = section.getBoundingClientRect().height - frame.getBoundingClientRect().height;
			frame.style.maxHeight = Math.max(1, Math.floor(viewport.clientHeight - overhead)) + "px";
			align(true);
		});
		const onScrollEnd = () => align();
		observer.observe(viewport);
		observer.observe(section);
		viewport.addEventListener("scrollend", onScrollEnd);
		return () => {
			observer.disconnect();
			viewport.removeEventListener("scrollend", onScrollEnd);
		};
	},

	// A separate content browser lets the card extend beyond even a one-row section.
	createPreview(owner, actions) {
		const origin = owner._cgHost;
		const doc = owner.ownerDocument, win = doc.defaultView;
		const frame = this.createFrame(doc, "preview");
		frame.className = "citation-graph-preview";
		frame.style.cssText = "position:fixed;z-index:2147483647;border:0;visibility:hidden;width:min(398px, 95vw);height:1px";
		doc.documentElement.appendChild(frame);
		let serial = 0, timer, top, inside = false, editing = false;
		const keep = () => win.clearTimeout(timer);
		const close = () => {
			if (editing) return;
			keep();
			serial++;
			inside = false;
			frame.style.visibility = "hidden";
		};
		const leave = () => {
			keep();
			if (inside || editing) return;
			timer = win.setTimeout(close, 240);
		};
		const enter = () => {
			inside = true;
			keep();
		};
		const exit = () => {
			inside = false;
			leave();
		};
		frame.addEventListener("mouseenter", enter);
		frame.addEventListener("mouseleave", exit);
		const escape = e => { if (e.key === "Escape") close(); };
		win.addEventListener("keydown", escape, true);
		let width = win.innerWidth, height = win.innerHeight;
		const resize = () => {
			if (width !== win.innerWidth || height !== win.innerHeight) close();
			width = win.innerWidth;
			height = win.innerHeight;
		};
		win.addEventListener("resize", resize);
		const scroll = e => {
			if (e.target.contains?.(owner)) close();
		};
		win.addEventListener("scroll", scroll, true);
		const ready = this.whenLoaded(frame).then(() => {
			if (!frame.isConnected) return;
			// Gecko can deliver pointer motion to the nested document without entering the XUL browser.
			const root = frame.contentDocument.documentElement;
			root.addEventListener("mousemove", enter);
			root.addEventListener("mouseleave", exit);
			this.attachHost(frame, {
				...actions,
				closePreview: close,
				setPreviewEditing(value) {
					editing = value === true;
					keep();
					if (!editing && owner._cgHost !== origin && owner._preview?.frame === frame) {
						const retired = owner._preview;
						owner._preview = null;
						win.setTimeout(() => retired.destroy(), 0);
					}
				},
				resizePreview(height, revision) {
					if (revision != null && revision !== serial) return;
					if (!Number.isFinite(height) || !height) return;
					frame.style.height = Math.min(height, win.innerHeight - 16) + "px";
					frame.style.top = Math.max(8, Math.min(top, win.innerHeight - height - 8)) + "px";
					if (revision != null) frame.style.visibility = "visible";
				}
			});
		});
		return {
			frame, leave, close,
			get editing() { return editing; },
			show: async (node, offset) => {
				if (editing) return;
				keep();
				const revision = ++serial;
				await ready;
				if (editing || serial !== revision || !owner.isConnected) return;
				const rect = owner.getBoundingClientRect();
				top = rect.top + offset - 24;
				const width = frame.getBoundingClientRect().width;
				const x = rect.left >= width + 8 ? rect.left - width : rect.right;
				frame.style.left = Math.max(0, Math.min(x, win.innerWidth - width)) + "px";
				this.post(frame, { cg: "preview", node, serial: revision, maxHeight: win.innerHeight - 16 });
			},
			destroy() {
				close();
				win.removeEventListener("keydown", escape, true);
				win.removeEventListener("resize", resize);
				win.removeEventListener("scroll", scroll, true);
				frame.remove();
			}
		};
	},

	async renderEgo(body, item) {
		let iframe = this.ensureEgoFrame(body, body.ownerDocument);
		await iframe._cgReady;
		let self = this;
		// Keep an active editor bound to its original paper until save or cancellation.
		if (!iframe._preview?.editing) {
			iframe._preview?.destroy();
			iframe._preview = null;
		}
		let papers = new Map();
		const actions = {
			...this.annotationActions(() => papers, item.libraryID),
			openPDF: id => self.openPDF(id, papers, item.libraryID),
			saveNoteSummary: (id, ...args) => self.saveNoteSummary(papers.get(id), item.libraryID, ...args),
			selectItem(id) {
				if (!papers.has(id)) return;
				iframe._preview?.close();
				return self.selectItem(Number(id));
			},
			log: msg => self.log("ego: " + msg)
		};
		let host = {
			...actions,
			mode: "ego",
			preview(id, top) {
				if (!papers.has(id) || !Number.isFinite(top)) return;
				iframe._preview ??= self.createPreview(iframe, actions);
				return iframe._preview.show(papers.get(id), top);
			},
			leavePreview: () => iframe._preview?.leave(),
			closePreview: () => iframe._preview?.close(),
			version: this.version,
			focusID: String(item.id),
			async getGraph() {
				const graph = await self.buildEgoGraph(item);
				papers = new Map(graph.nodes.map(node => [node.id, node]));
				return JSON.stringify(graph);
			},
			openFull() {
				return self.openGraphForItem(item);
			},
			setHeight(px) {
				if (Number.isFinite(px) && px > 0) iframe.style.height = Math.min(900, Math.ceil(px)) + "px";
			}
		};
		this.attachHost(iframe, host);
	}
};
