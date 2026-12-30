/* exported ChatDock */
/* global Notices, Zotero, PaperChat */
"use strict";

var ChatDock = {
	windows: new Map(),
	requests: new WeakMap(),

	register(win, plugin) {
		const doc = win.document;
		const library = doc.getElementById("zotero-view-item-sidenav");
		const context = doc.getElementById("zotero-context-pane-sidenav");
		const navs = [library, context].filter(nav => nav?.querySelector(".inherit-flex"));
		if (!navs.length) return;
		// Zotero collapses the entire context pane when a custom tab follows the library.
		// Keep its native navigation column reachable while the content is closed.
		const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
		style.textContent = `
			#zotero-context-pane.standard[collapsed=true].citation-graph-active {
				visibility: visible !important; min-width: 37px; max-width: 37px;
			}
			#zotero-context-pane.standard[collapsed=true].citation-graph-active > vbox { display: none; }
		`;
		doc.documentElement.append(style);
		const close = () => {
			this.requests.delete(win);
			if (PaperChat.panel?.frame.ownerGlobal === win) PaperChat.panel?.close();
		};
		const onClick = event => {
			if (event.target.closest("[data-pane], [data-action]")) close();
		};
		const buttons = navs.map(nav => {
			const button = doc.createElementNS("http://www.w3.org/1999/xhtml", "button");
			button.className = "btn citation-graph-chat-toggle";
			button.title = "ChatGPT · 论文问答";
			button.setAttribute("aria-label", button.title);
			button.setAttribute("aria-pressed", "false");
			button.style.cssText = "flex:none;max-height:none;border:0;background-color:transparent;background-image:url(resource://citationgraph/icons/chat.svg);background-size:20px;background-repeat:no-repeat;background-position:center;cursor:pointer";
			button.addEventListener("click", () => {
				if (button.getAttribute("aria-pressed") === "true") return close();
				this.open(win, plugin).catch(error => {
					Zotero.logError(error);
					Notices.show(win, "无法打开论文问答。" + (error.message || String(error)));
				});
			});
			nav.querySelector(".inherit-flex").before(button);
			nav.addEventListener("click", onClick, true);
			return button;
		});
		const outer = doc.getElementById("zotero-context-pane");
		const observer = Zotero.Notifier.registerObserver({
			notify: (action, type, ids, data) => {
				if (action !== "select" || ids[0] !== win.Zotero_Tabs.selectedID) return;
				this.requests.delete(win);
				const tab = data[ids[0]];
				outer?.classList.toggle("citation-graph-active", tab.type === plugin.TAB_TYPE);
				if (context && tab.type === plugin.TAB_TYPE) context.hidden = false;
				const current = PaperChat.panel;
				if (!current || current.floating) return;
				if (tab.type === "reader" && current.frame.parentElement?.id === "zotero-context-pane-inner"
					&& current.accepts(win.Zotero_Tabs._getTab(ids[0]).tab.data.itemID)) return current.render();
				close();
			}
		}, ["tab"], "citationGraphChat");
		this.windows.set(win, () => {
			close();
			outer?.classList.remove("citation-graph-active");
			style.remove();
			Zotero.Notifier.unregisterObserver(observer);
			for (const nav of navs) nav.removeEventListener("click", onClick, true);
			for (const button of buttons) button.remove();
		});
	},

	unregister(win) {
		this.windows.get(win)?.();
		this.windows.delete(win);
	},

	async open(win, plugin) {
		const tabs = win.Zotero_Tabs;
		const id = tabs.selectedID;
		const graph = plugin._tabs.get(id);
		const library = !graph && tabs.selectedType === "library";
		const items = library ? win.ZoteroPane.getSelectedItems() : [];
		const selected = () => graph ? graph.host.chatItemID : Zotero.Reader.getByTabID(id)?.itemID;
		const key = library ? items.map(item => item.id).join(",") : selected();
		const current = () => !win.closed && this.requests.get(win) === current && tabs.selectedID === id
			&& (library ? this.librarySelection(win) : selected()) === key;
		this.requests.set(win, current);
		try {
			if (items.length > 1 && items.every(item => item.isRegularItem?.() && !item.deleted && item.libraryID === items[0].libraryID)) {
				const opened = await plugin.openResearch(win, "compare", items, current);
				if (opened === false && current()) Notices.show(win, "所选论文中没有可用的本地 PDF 或摘要。");
				return;
			}
			const itemID = library ? (items.length === 1 && items[0].id) : key;
			if (!itemID) return Notices.show(win, graph ? "请在图谱中选中一篇论文。" : "请选择一篇论文或 PDF。");
			const pdf = await plugin.localPDF(Zotero.Items.get(Number(itemID)));
			if (!current()) return;
			if (!pdf) return Notices.show(win, "本地未找到这篇论文的 PDF。");
			await PaperChat.open(win, pdf, "");
		}
		catch (error) {
			if (current()) throw error;
		}
		finally {
			if (this.requests.get(win) === current) this.requests.delete(win);
		}
	},

	librarySelection(win) {
		return win.ZoteroPane.getSelectedItems().map(item => item.id).join(",");
	},

	mount(win, frame) {
		const library = win.Zotero_Tabs.selectedType === "library";
		const doc = win.document;
		const deck = doc.getElementById(library ? "zotero-item-pane-content" : "zotero-context-pane-deck");
		const nav = doc.getElementById(library ? "zotero-view-item-sidenav" : "zotero-context-pane-sidenav");
		const button = nav?.querySelector(".citation-graph-chat-toggle");
		if (!deck || !button) throw Error("当前 Zotero 窗口没有可用的论文问答侧栏。");
		let selection;
		if (library) {
			deck.parentElement.collapsed = false;
			const original = this.librarySelection(win);
			selection = new win.MutationObserver(() => {
				if (this.librarySelection(win) !== original) PaperChat.panel?.close();
			});
			selection.observe(deck.parentElement, { attributes: true, attributeFilter: ["view-type"] });
		}
		else {
			nav.hidden = false;
			win.ZoteroContextPane.collapsed = false;
		}
		button.setAttribute("aria-pressed", "true");
		button.style.backgroundColor = "var(--accent-blue10)";
		frame.style.cssText = "flex:1; min-height:0; min-width:0; border:0; background:Canvas";
		deck.hidden = true;
		deck.after(frame);
		frame._chatRestore = () => {
			selection?.disconnect();
			deck.hidden = false;
			button.setAttribute("aria-pressed", "false");
			button.style.backgroundColor = "transparent";
		};
	},

	// Keep the user's persisted pane width intact while a second conversation is visible.
	side(frame, visible) {
		if (!visible) {
			frame._restoreSide?.();
			delete frame._restoreSide;
			return;
		}
		if (frame._restoreSide) return;
		const child = frame._chatWindow;
		if (child && !child.closed) {
			const { outerWidth, screenX, screen } = child;
			const width = Math.min(screen.availWidth, 920, outerWidth + 390);
			if (width <= outerWidth) return;
			child.moveTo(Math.max(screen.availLeft, screenX + outerWidth - width), child.screenY);
			child.resizeTo(width, child.outerHeight);
			frame._restoreSide = () => {
				if (child.closed) return;
				child.resizeTo(outerWidth, child.outerHeight);
				child.moveTo(screenX, child.screenY);
			};
			return;
		}
		const pane = frame.closest("#zotero-context-pane, #zotero-item-pane");
		if (!pane) return;
		const width = pane.getBoundingClientRect().width;
		const original = pane.style.getPropertyValue("min-width");
		const priority = pane.style.getPropertyPriority("min-width");
		const target = Math.min(940, Math.max(755, width + 390));
		if (target <= width) return;
		pane.style.setProperty("min-width", "min(" + target + "px, 100vw - 350px)", "important");
		frame._restoreSide = () => pane.style.setProperty("min-width", original, priority);
	},

	unmount(frame) {
		frame._chatRestore?.();
		frame.remove();
	}
};
