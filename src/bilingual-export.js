/* exported BilingualExport */
/* global Zotero, ChromeUtils, Components */

var BilingualExport = {
	html(title, pages, bilingual) {
		const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
		const sections = pages.map(page => {
			const rows = page.paragraphs.map(({ text, translation, heading }) => {
				const source = bilingual ? "<p class=source>" + escape(text) + "</p>" : "";
				return '<div class="' + (heading ? "heading" : "pair") + '">' + source + "<p>" + escape(translation) + "</p></div>";
			}).join("");
			return "<section><h2>PDF · " + (page.index + 1) + "</h2>" + (rows || "<p>本页没有译文。</p>") + "</section>";
		});
		return `<!doctype html><meta charset="utf-8">
			<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
			<title>${escape(title)}</title><style>
				@page { size:A4; margin:18mm }
				body { margin:0; font:11pt/1.65 system-ui,sans-serif; color:#182333; overflow-wrap:anywhere }
				h1 { font-size:18pt; line-height:1.3; margin:0 0 14pt }
				h2 { font:10pt system-ui,sans-serif; color:#47566b; border-bottom:1px solid #b8c4d2; padding-bottom:5pt }
				h1,h2,.heading { break-after:avoid }
				section+section { break-before:page }
				div { margin:10pt 0; break-inside:avoid }
				p { margin:0; white-space:pre-wrap }
				.source { color:#435369; font-size:10pt; margin-bottom:3pt }
				.heading { font-size:13pt; font-weight:bold }
			</style><h1>${escape(title)}</h1>${sections.join("")}`;
	},

	async print(html, destination, replace) {
		const { HiddenBrowser } = ChromeUtils.importESModule("chrome://zotero/content/HiddenBrowser.mjs");
		const { IOUtils, PathUtils } = Zotero.getMainWindow();
		const { classes, interfaces } = Components;
		const settings = classes["@mozilla.org/gfx/printsettings-service;1"].getService(interfaces.nsIPrintSettingsService).createNewPrintSettings();
		settings.isInitializedFromPrinter = true;
		settings.isInitializedFromPrefs = true;
		settings.outputFormat = interfaces.nsIPrintSettings.kOutputFormatPDF;
		settings.outputDestination = interfaces.nsIPrintSettings.kOutputDestinationFile;
		settings.printSilent = true;
		settings.printerName = "Zotero";
		settings.paperSizeUnit = interfaces.nsIPrintSettings.kPaperSizeInches;
		settings.paperWidth = 210 / 25.4;
		settings.paperHeight = 297 / 25.4;
		settings.usePageRuleSizeAsPaperSize = true;
		for (const field of ["headerStrCenter", "headerStrLeft", "headerStrRight", "footerStrCenter", "footerStrLeft", "footerStrRight"]) {
			settings[field] = "";
		}
		// Gecko cannot print chrome-created blob URLs in Zotero's content process.
		const source = await IOUtils.createUniqueFile(PathUtils.tempDir, "translation.html", 0o600);
		let temp, browser;
		try {
			await IOUtils.writeUTF8(source, html);
			temp = await IOUtils.createUniqueFile(PathUtils.parent(destination), ".translation.pdf", 0o600);
			browser = new HiddenBrowser({ useHiddenFrame: false });
			if (!await browser.load(source)) throw Error("Translation document failed to load");
			await browser.waitForDocument();
			settings.toFileName = temp;
			await browser.browsingContext.print(settings);
			const prefix = await IOUtils.read(temp, { maxBytes: 5 });
			if (String.fromCharCode(...prefix) !== "%PDF-") throw Error("Invalid PDF output");
			await IOUtils.move(temp, destination, { noOverwrite: !replace });
		}
		finally {
			browser?.destroy();
			await Promise.all([IOUtils.remove(source, { ignoreAbsent: true }),
				temp && IOUtils.remove(temp, { ignoreAbsent: true })]);
		}
	},

	async save(pdf, pages, bilingual) {
		const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		const win = Zotero.getMainWindow();
		const title = pdf.parentItem?.getField("title") || pdf.attachmentFilename.replace(/\.pdf$/i, "");
		const picker = new FilePicker();
		picker.init(win, "导出 PDF", picker.modeSave);
		picker.defaultString = pdf.attachmentFilename.replace(/\.pdf$/i, "") + (bilingual ? "-双语.pdf" : "-译文.pdf");
		picker.defaultExtension = "pdf";
		picker.appendFilter("PDF", "*.pdf");
		const result = await picker.show();
		if (result !== picker.returnOK && result !== picker.returnReplace) return "";
		const target = picker.file;
		if (!/\.pdf$/i.test(target)) return "文件名必须以 .pdf 结尾。";
		const original = Zotero.File.pathToFile(await pdf.getFilePathAsync());
		const file = Zotero.File.pathToFile(target);
		if (file.exists()) {
			original.normalize();
			file.normalize();
			if (original.equals(file)) return "请选择其他文件，不能覆盖原文。";
		}
		await this.print(this.html(title, pages, bilingual), target, result === picker.returnReplace);
		return "已导出 PDF。";
	}
};
