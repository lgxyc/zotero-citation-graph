/* global fixture, readerChat, withClipboard */
/* exported checkRealPaste */
async function checkRealPaste(context) {
	const { key, click, type, wait, shot, record } = context;
	const { open, close, find } = readerChat(context);
	await open();
	const question = "From the attached image, what exact label appears in the yellow box, and what are the color and text of the box directly above that yellow box? Answer in one short English sentence.";
	const field = find("#question");
	let trusted = false;
	field.addEventListener("paste", event => {
		trusted = event.isTrusted && event.clipboardData.files[0]?.type === "image/png";
	}, { once: true });
	const clipboard = await withClipboard(fixture.image, "png", async () => {
		await click(field);
		await wait(() => field.ownerDocument.activeElement === field, "focused image question");
		await key("v", { metaKey: true });
	});
	await record("paste", { trusted, clipboard });
	if (!trusted || clipboard !== "restored") throw Error("Missing trusted PNG paste or changed clipboard");
	const image = await wait(() => find("#attachments img")?.naturalWidth && find("#attachments img"), "external PNG");
	if (image.naturalWidth !== 276 || image.naturalHeight !== 352 || image.alt !== "粘贴的图片") throw Error("Unexpected pasted image");
	const url = image.src;
	await type(question);
	await wait(() => field.value === question && !find("#send").disabled, "image question ready");
	await shot("attached");
	await click(find("#send"));
	const answer = await wait(() => {
		if (find("#error").textContent) throw Error(find("#error").textContent);
		return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent;
	}, "Codex answer about pasted diagram", 115000);
	if (!/scale/i.test(answer) || !/pink/i.test(answer) || !/mask\s*\(opt\.?\)/i.test(answer)) throw Error("Incorrect Figure 2 answer: " + answer);
	await shot("answer");
	await close();
	await open();
	const saved = await wait(() => find("#messages .images img")?.naturalWidth && find("#messages .images img"), "saved pasted figure");
	if (saved.src !== url || find(".image-page") || find(".assistant").textContent !== answer) throw Error("Changed pasted figure, page or answer");
	await shot("restored");
	await click(find("#messages .quote-image"));
	await wait(() => find("#attachments img")?.src === url && !find("#attachments span")
		&& !find("#question").value && find("#question:focus"), "quote pasted figure without a page");
	await shot("quoted");
	await click(find(".remove-image"));
	await wait(() => !find("#attachments img") && saved.isConnected, "keep pasted figure in history");
	await record("paste-answer", { model: find("#model").value, question, answer, restored: true, pageBadge: false });
	await close();
}
