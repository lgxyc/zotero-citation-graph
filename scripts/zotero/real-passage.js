/* global Zotero */
/* exported selectPassage */
async function selectPassage({ win, reader, viewer, view, wait, shot, scroll }, pageNumber = 4, expected = "We compute the dot products", screenshot) {
	const page = viewer.getPageView(pageNumber - 1);
	await scroll(viewer.container, page.div.getBoundingClientRect().top - viewer.container.getBoundingClientRect().top);
	await wait(() => viewer.currentPageNumber === pageNumber && page.canvas && view._pdfPages[pageNumber - 1]?.chars, "PDF page " + pageNumber);
	if (!screenshot) await shot("figure");
	const chars = view._pdfPages[pageNumber - 1].chars;
	const needle = expected.replaceAll(" ", "");
	// One PDF glyph can represent several UTF-16 units (for example a ligature).
	const letters = [];
	let text = "";
	for (const char of chars) {
		const value = char.c.trim();
		text += value;
		for (let i = 0; i < value.length; i++) letters.push(char);
	}
	const index = text.indexOf(needle);
	if (index < 0) throw Error("Missing " + expected + " on page " + pageNumber);
	const rect = letters[index].rect;
	const y = page.viewport.convertToViewportPoint(rect[0], rect[1])[1];
	await scroll(viewer.container, page.canvas.getBoundingClientRect().top + y - viewer.container.clientHeight * .4);
	await shot(screenshot || "equation");
	const outer = reader._iframe.getBoundingClientRect();
	const frame = view._iframe.getBoundingClientRect();
	// Match the page origin used by Reader.pointerEventToPosition.
	const bounds = page.div.getBoundingClientRect();
	function mouse(type, char, end) {
		const [left, bottom, right, top] = char.rect;
		const [x, y] = page.viewport.convertToViewportPoint(end ? right : left, (top + bottom) / 2);
		win.windowUtils.sendMouseEvent(type, outer.left + frame.left + bounds.left - page.div.scrollLeft + x,
			outer.top + frame.top + bounds.top - page.div.scrollTop + y, 0, 1, 0);
	}
	mouse("mousedown", letters[index]);
	mouse("mousemove", letters[index + needle.length - 1], true);
	await Zotero.Promise.delay(150);
	mouse("mouseup", letters[index + needle.length - 1], true);
	return expected;
}
