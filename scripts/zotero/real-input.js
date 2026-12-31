/* global activateZotero, Zotero, Components, Services, ChromeUtils */
/* exported realInput */
function realInput(win) {
	const pause = ms => Zotero.Promise.delay(ms);
	const events = { ChromeUtils, KeyboardEvent: win.KeyboardEvent, navigator: win.navigator };
	events.window = events;
	for (const [name, value] of Object.entries({ Components, Cc: Components.classes, Ci: Components.interfaces, Cu: Components.utils, ChromeUtils })) {
		Object.defineProperty(events, name, { value });
	}
	Services.scriptloader.loadSubScript("chrome://remote/content/external/EventUtils.js", events);
	async function foreground() {
		if (win.document.hasFocus()) return;
		await activateZotero();
		for (let i = 0; i < 30 && !win.document.hasFocus(); i++) await pause(100);
		if (!win.document.hasFocus()) throw Error("Isolated Zotero window lost focus");
	}
	function point(el, fx = .5, fy = .5) {
		const rect = el?.getBoundingClientRect();
		if (!rect?.width || !rect.height || el.disabled) throw Error("Unavailable control: " + el?.id + " " + el?.className);
		const x = rect.left + rect.width * fx, y = rect.top + rect.height * fy;
		const doc = el.ownerDocument;
		const hit = doc.elementFromPoint(x, y);
		if (!el.contains(hit) && !hit?.contains(el)) throw Error("Obscured " + el.id + " " + el.className + " by " + hit?.id + " " + hit?.className);
		return [x + doc.defaultView.mozInnerScreenX - win.mozInnerScreenX, y + doc.defaultView.mozInnerScreenY - win.mozInnerScreenY];
	}
	async function click(el, options = {}, fx, fy) {
		await foreground();
		const [x, y] = point(el, fx, fy);
		events.synthesizeMouseAtPoint(x, y, { type: "mousemove" }, win);
		events.synthesizeMouseAtPoint(x, y, options, win);
		await pause(100);
	}
	async function scroll(el, delta) {
		await foreground();
		const [x, y] = point(el);
		if (!Number.isFinite(delta) || !el.clientHeight) throw Error("Invalid wheel target");
		const steps = Math.ceil(Math.abs(delta) / (el.clientHeight * .7));
		for (let i = 0; i < steps; i++) {
			win.windowUtils.sendWheelEvent(x, y, 0, Math.round(delta * win.devicePixelRatio / steps), 0, 0, 0, 0, Math.sign(delta), 0);
			await pause(70);
		}
		await pause(350);
	}
	async function key(name, modifiers = {}) {
		await foreground();
		events.synthesizeKey(name.length === 1 ? name : "KEY_" + name, modifiers, win);
		await pause(80);
	}
	async function type(text) {
		await foreground();
		for (const letter of text) events.synthesizeKey(letter, {}, win);
		await pause(150);
	}
	async function drag(el, dx, dy, fx, fy) {
		await foreground();
		const [x, y] = point(el, fx, fy);
		win.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
		for (let step = 1; step <= 8; step++) {
			win.windowUtils.sendMouseEvent("mousemove", x + dx * step / 8, y + dy * step / 8, 0, 1, 0);
			await pause(25);
		}
		win.windowUtils.sendMouseEvent("mouseup", x + dx, y + dy, 0, 1, 0);
		await pause(100);
	}
	return { click, scroll, key, type, drag, foreground };
}
