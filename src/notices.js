/* exported Notices */
"use strict";

var Notices = (() => {
	const active = new Map();
	let stopped = false;

	function show(win, message) {
		if (stopped || !win || win.closed || !win.document?.documentElement) return;
		const previous = active.get(win);
		if (previous?.message === message) return;
		previous?.remove();

		const doc = win.document;
		const notice = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
		notice.setAttribute("role", "status");
		notice.setAttribute("aria-live", "polite");
		notice.setAttribute("aria-atomic", "true");
		notice.style.cssText = `
			position:fixed; z-index:2147483647; bottom:clamp(12px, 5vh, 40px);
			left:50%; transform:translateX(-50%); pointer-events:none; user-select:none;
			box-sizing:border-box; width:max-content; max-width:min(32em, 92vw);
			padding:10px 16px; border-radius:10px; border:1px solid color-mix(in srgb, CanvasText 16%, transparent);
			box-shadow:0 4px 18px #0002; background:var(--material-background, Canvas);
			color:var(--fill-primary, CanvasText); font:500 14px/1.5 system-ui, sans-serif;
			overflow-wrap:anywhere; white-space:normal;
		`;
		const icon = doc.createElementNS(notice.namespaceURI, "span");
		icon.setAttribute("aria-hidden", "true");
		icon.style.cssText = "display:inline-block;margin-inline-end:9px;border:1.5px solid;border-radius:50%;width:14px;text-align:center;font:bold 12px/14px system-ui;color:var(--accent-blue, LinkText)";
		icon.textContent = "i";
		doc.documentElement.append(notice);
		// Mount the empty live region before announcing its contents.
		const announce = win.setTimeout(() => notice.append(icon, message), 0);
		const timer = win.setTimeout(remove, 4500);
		function remove() {
			win.clearTimeout(announce);
			win.clearTimeout(timer);
			win.removeEventListener("unload", remove);
			notice.remove();
			active.delete(win);
		}
		win.addEventListener("unload", remove, { once: true });
		active.set(win, { message, remove });
	}

	function shutdown() {
		stopped = true;
		for (const notice of active.values()) notice.remove();
	}

	return { show, shutdown };
})();
