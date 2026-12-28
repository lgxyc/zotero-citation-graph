/* exported ChatWindow */
/* global Zotero */
"use strict";

var ChatWindow = {
	geometry(child) {
		return { x: child.screenX, y: child.screenY, width: child.outerWidth, height: child.outerHeight };
	},

	async open(win, alwaysOnTop) {
		const screen = win.screen;
		const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
		let saved;
		try {
			saved = JSON.parse(Zotero.Prefs.get("citationgraph.chatWindow") || "{}");
		}
		catch { saved = {}; }
		// Pinning creates a replacement before the previous window closes.
		if (this.child && !this.child.closed) saved = this.geometry(this.child);
		const read = (key, fallback) => Number.isFinite(saved?.[key]) ? saved[key] : fallback;
		const width = clamp(read("width", 520), 340, screen.availWidth);
		const height = clamp(read("height", 720), 360, screen.availHeight);
		const x = clamp(read("x", win.screenX + win.outerWidth - width - 20),
			screen.availLeft, screen.availLeft + screen.availWidth - width);
		const y = clamp(read("y", win.screenY + 48),
			screen.availTop, screen.availTop + screen.availHeight - height);
		const features = "chrome,dialog=no,resizable,minimizable,close" + (alwaysOnTop ? ",alwaysOnTop" : "");
		const child = win.openDialog("about:blank", "_blank", features + `,width=${width},height=${height},left=${x},top=${y}`);
		try {
			await new Promise((resolve, reject) => {
				child.addEventListener("load", resolve, { once: true });
				child.addEventListener("DOMWindowClose", () => reject(Error("问答窗口已关闭")), { once: true });
			});
			const doc = child.document;
			doc.title = "ChatGPT · 论文问答";
			doc.body.style.cssText = "margin:0;overflow:hidden";
			const frame = doc.createXULElement("browser");
			frame.className = "citation-graph-chat";
			frame.setAttribute("type", "content");
			frame.setAttribute("src", "resource://citationgraph/chat.html");
			frame.style.cssText = "display:block;width:100vw;height:100vh;border:0;background:Canvas";
			doc.body.append(frame);
			child.resizeTo(width, height);
			child.moveTo(x, y);
			this.child = child;
			frame._chatWindow = child;
			child.addEventListener("unload", () => {
				if (this.child !== child) return;
				this.child = null;
				const geometry = this.geometry(child);
				if (geometry.width && geometry.height) Zotero.Prefs.set("citationgraph.chatWindow", JSON.stringify(geometry));
			}, { once: true });
			return frame;
		}
		catch (error) {
			child?.close();
			throw error;
		}
	},

	close(frame) {
		const child = frame._chatWindow;
		if (child && !child.closed) child.close();
	}
};
