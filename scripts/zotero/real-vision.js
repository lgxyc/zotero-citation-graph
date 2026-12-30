/* global readerChat */
/* exported checkRealVision */
async function checkRealVision(context) {
	const { win, reader, viewer, view, pdf, click, key, type, wait, scroll, shot, record } = context;
	const { open, close, find } = readerChat(context);
	const annotations = pdf.getAnnotations().length;
	await open();
	await wait(() => find("#capture:enabled"), "capture for the active paper");
	const model = find("#model").value;
	const page = viewer.getPageView(3);
	const source = viewer.container;
	for (let i = 0; i < 6; i++) {
		const distance = page.div.getBoundingClientRect().top - source.getBoundingClientRect().top;
		if (Math.abs(distance) < 4) break;
		await scroll(source, distance);
	}
	await wait(() => viewer.currentPageNumber === 4 && page.canvas && page.renderingState === 3, "rendered Figure 2");
	await click(find("#capture"));
	const capture = () => wait(() => view._iframe.ownerDocument.querySelector(".citation-graph-capture"), "capture overlay");
	const cancelled = await capture();
	await key("Escape");
	await wait(() => !cancelled.isConnected && !find("#attachments img"), "cancel screenshot");
	await click(find("#capture"));
	const overlay = await capture();
	await wait(() => overlay.ownerDocument.activeElement === overlay && win.document.hasFocus(), "focused capture overlay");
	const trusted = [];
	for (const name of ["pointerdown", "pointermove", "pointerup"]) {
		overlay.addEventListener(name, event => { if (event.isTrusted) trusted.push(name); }, { once: true });
	}
	// The left diagram of Figure 2 in the hash-checked arXiv v7 PDF, in page fractions.
	const region = [.225, .078, .45, .3];
	const canvas = page.canvas.getBoundingClientRect();
	const outer = reader._iframe.getBoundingClientRect();
	const inner = view._iframe.getBoundingClientRect();
	function mouse(action, x, y) {
		const left = inner.left + canvas.left + canvas.width * x;
		const top = inner.top + canvas.top + canvas.height * y;
		if (!overlay.contains(overlay.ownerDocument.elementFromPoint(left, top))) throw Error("Capture point outside reader");
		win.windowUtils.sendMouseEvent(action, outer.left + left, outer.top + top, 0, 1, 0);
	}
	mouse("mousedown", region[0], region[1]);
	mouse("mousemove", region[2], region[3]);
	await shot("crop");
	mouse("mouseup", region[2], region[3]);
	if (trusted.length !== 3) throw Error("Incomplete trusted drag: " + trusted);
	const image = await wait(() => !overlay.isConnected && find("#attachments img")?.naturalWidth && find("#attachments img"), "cropped figure");
	if (image.naturalWidth < 100 || image.naturalHeight < 100 || !image.alt.includes("第 4 页")) throw Error("Unexpected screenshot");
	const url = image.src;
	await click(image);
	const preview = await wait(() => find("#preview[open] img")?.src === url && find("#preview img"), "preview crop");
	await click(preview);
	await wait(() => preview.classList.contains("zoom"), "zoom preview");
	await shot("zoom");
	await key("Escape");
	await wait(() => !find("#preview").open, "close preview");
	const question = "In the attached diagram only, what exact text is inside the pink box, and what is the color and label of the box immediately above it? Answer in one short English sentence.";
	await click(find("#question"));
	await type(question);
	await wait(() => find("#question").value === question && !find("#send").disabled, "image question ready");
	await shot("attached");
	await click(find("#send"));
	const answer = await wait(() => {
		if (find("#error").textContent) throw Error(find("#error").textContent);
		return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent;
	}, "Codex answer from diagram", 115000);
	if (!/mask\s*\(opt\.?\)/i.test(answer) || !/green/i.test(answer) || !/softmax/i.test(answer)) {
		throw Error("Incorrect Figure 2 answer: " + answer);
	}
	await shot("answer");
	await close();
	await open();
	await wait(() => find("#capture:enabled"), "capture for the active paper");
	const badge = await wait(() => find("#messages .images img")?.naturalWidth && find("#messages .image-page"), "restored screenshot");
	if (find("#messages .images img").src !== url || badge.textContent !== "p. 4" || find(".assistant").textContent !== answer) {
		throw Error("Saved screenshot or answer changed on reopen");
	}
	await scroll(source, -source.scrollTop);
	await wait(() => viewer.currentPageNumber === 1, "page 1 before screenshot jump");
	await click(badge);
	const mark = await wait(() => viewer.currentPageNumber === 4 && page.div.querySelector(".citation-graph-passage > div"), "screenshot region");
	const rect = mark.getBoundingClientRect();
	const box = page.canvas.getBoundingClientRect();
	const actual = [(rect.left - box.left) / box.width, (rect.top - box.top) / box.height,
		(rect.right - box.left) / box.width, (rect.bottom - box.top) / box.height];
	if (actual.some((value, index) => Math.abs(value - region[index]) > .01)) throw Error("Screenshot jump missed the diagram: " + actual);
	await shot("jump");
	await wait(() => !mark.isConnected, "temporary screenshot highlight cleared");
	if (pdf.getAnnotations().length !== annotations) throw Error("Screenshot created a permanent annotation");
	await click(find("#messages .quote-image"));
	await wait(() => find("#attachments img")?.src === url && find("#attachments span")?.textContent === "p. 4"
		&& !find("#question").value && find("#question:focus"), "quote only the screenshot");
	await shot("quoted");
	await click(find(".remove-image"));
	await wait(() => !find("#attachments img") && find("#messages .images img")?.src === url, "remove draft copy");
	await click(find(".user-row .reuse"));
	await wait(() => find("#attachments img")?.src === url && find("#question").value === question, "reuse screenshot and prompt");
	await click(find(".remove-image"));
	await wait(() => !find("#attachments img") && find("#question").value === question, "remove reused image only");
	await record("vision", { model, question, answer, trusted, region, actual, restored: true, fromPage: 1, toPage: 4 });
	await close();
}
