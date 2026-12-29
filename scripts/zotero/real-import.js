/* global Zotero, ChromeUtils */
/* exported importPaper, withClipboard */
async function importPaper({ win, paper, wait, shot, record, key, foreground, keyword }) {
	const authors = paper.creators.map(person => person.lastName + ", " + person.firstName).join(" and ");
	const bib = `@article{paper${paper.date}${paper.metadataOnly ? "t2t" : ""},
	title = {{${paper.title}}},
	author = {${authors}},
	year = {${paper.date}},
	doi = {${paper.DOI}},
	url = {${paper.url}},
	${keyword ? "journal = {arXiv}, keywords = {" + keyword + "}," : ""}
	${paper.path ? "file = {Full Text:" + paper.path + ":application/pdf}" : ""}
}`;
	await foreground();
	const command = win.document.getElementById("cmd_zotero_importFromClipboard");
	let trusted = false;
	const observe = event => { trusted = event.isTrusted; };
	command.addEventListener("command", observe);
	let status;
	try {
		status = await withClipboard(bib, "text", () => key("I", { metaKey: true, shiftKey: true, altKey: true }));
	}
	finally { command.removeEventListener("command", observe); }
	if (!trusted) throw Error("Missing trusted import command");
	const item = await wait(() => win.ZoteroPane.getSelectedItems().find(
		entry => entry.getField("DOI") === paper.DOI && entry.getField("title") === paper.title
	), "imported " + paper.title);
	if (paper.metadataOnly) {
		if (item.getCreators().length !== paper.creators.length || item.getField("date") !== paper.date)
			throw Error("Unexpected companion metadata");
		await shot("companion");
		await record("metadata-only", { title: paper.title, source: paper.source, trusted, clipboard: status });
		return { item };
	}
	const pdf = await wait(() => item.getAttachments().map(id => Zotero.Items.get(id))
		.find(entry => entry.isPDFAttachment()), "imported PDF");
	await shot("import-" + paper.date);
	await record("clipboard-import", { title: item.getField("title"), file: pdf.attachmentContentType, trusted, clipboard: status });
	return { item, pdf };
}

async function withClipboard(value, format, action) {
	// Keep every pasteboard format in memory until the input pipe closes, including on a probe crash.
	const helper = `ObjC.import("AppKit");
function run(args) {
	const board = $.NSPasteboard.generalPasteboard;
	const original = board.changeCount;
	const saved = $.NSMutableArray.alloc.init;
	const items = board.pasteboardItems;
	for (let i = 0; i < items.count; i++) {
		const item = items.objectAtIndex(i);
		const copy = $.NSPasteboardItem.alloc.init;
		const types = item.types;
		for (let j = 0; j < types.count; j++) {
			const type = types.objectAtIndex(j);
			const data = item.dataForType(type);
			if (data.isNil() || !copy.setDataForType(data, type)) throw Error("Cannot preserve clipboard");
		}
		saved.addObject(copy);
	}
	if (board.changeCount !== original) throw Error("Clipboard changed");
	board.clearContents;
	let stamp = board.changeCount;
	try {
		const ok = args[1] === "png"
			? board.setDataForType($.NSData.dataWithContentsOfFile(args[0]), $.NSPasteboardTypePNG)
			: board.setStringForType(args[0], $.NSPasteboardTypeString);
		if (!ok) throw Error("Clipboard unavailable");
		stamp = board.changeCount;
		$.NSFileHandle.fileHandleWithStandardOutput.writeData($("ready").dataUsingEncoding($.NSUTF8StringEncoding));
		$.NSFileHandle.fileHandleWithStandardInput.availableData;
	}
	finally {
		if (board.changeCount === stamp) {
			board.clearContents;
			if (saved.count && !board.writeObjects(saved)) throw Error("Clipboard restore failed");
			const restored = board.pasteboardItems;
			if (restored.count !== saved.count) throw Error("Incomplete clipboard restore");
			for (let i = 0; i < saved.count; i++) {
				const copy = saved.objectAtIndex(i);
				const item = restored.objectAtIndex(i);
				for (let j = 0; j < copy.types.count; j++) {
					const type = copy.types.objectAtIndex(j);
					if (!copy.dataForType(type).isEqualToData(item.dataForType(type))) throw Error("Clipboard data changed");
				}
			}
		}
		else stamp = null;
	}
	return stamp === null ? "changed externally" : "restored";
}`;
	const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
	const clipboard = await Subprocess.call({
		command: "/usr/bin/osascript", arguments: ["-l", "JavaScript", "-e", helper, value, format], stderr: "pipe"
	});
	let result;
	try {
		if (await clipboard.stdout.readString(5) !== "ready") throw Error("Cannot prepare clipboard");
		await action();
	}
	finally {
		await clipboard.stdin.close();
		result = await clipboard.wait();
	}
	const status = (await clipboard.stdout.readString()).trim();
	if (result.exitCode || !["restored", "changed externally"].includes(status)) throw Error("Clipboard helper failed");
	return status;
}
