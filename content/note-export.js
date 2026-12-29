/* exported NoteExport */
"use strict";

var NoteExport = (() => {
	function tree(node) {
		if (node.nodeType === Node.TEXT_NODE) return node.data;
		if (node.localName === "img") return ["img", node.src];
		return [node.localName, node.getAttribute("display"), ...Array.from(node.childNodes, tree)];
	}

	async function png(preview) {
		const copy = preview.cloneNode(true);
		copy.removeAttribute("id");
		copy.hidden = false;
		copy.className = "note-print";
		const css = `.note-print { box-sizing: border-box; width: 760px; padding: 42px; margin: 0; background: white; color: #182333; font: 16px/1.65 system-ui,sans-serif; overflow-wrap: anywhere; }
.note-print h1 { font-size: 1.5em; margin-top: 0; }
.note-print h2 { font-size: 1.3em; }
.note-print img { display: block; max-width: 100%; }
.note-print blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #9bb0c8; }
.note-print pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.note-print table { border-collapse: collapse; }
.note-print td, .note-print th { border: 1px solid #bac6d3; padding: 4px 8px; }
.note-print button { color: #175da4; font: inherit; background: transparent; border: 0; text-align: left; padding: 0; overflow-wrap: anywhere; }`;
		const sheet = new CSSStyleSheet();
		sheet.replaceSync("body > .note-print { position: fixed; left: -10000px; top: 0; }" + css);
		document.adoptedStyleSheets.push(sheet);
		document.body.append(copy);
		try {
			await Promise.all(Array.from(copy.querySelectorAll("img"), img => img.decode()));
			await document.fonts.ready;
			const width = copy.offsetWidth, height = copy.offsetHeight;
			if (!height || height > 16000 || copy.scrollWidth > width) throw Error("笔记过长或内容过宽，请分段导出或使用 PDF。");
			const canvas = document.createElement("canvas");
			canvas.width = width * 2;
			canvas.height = height * 2;
			// SVG image mode disables scripts and external resources. Inline only the note's layout.
			const markup = new XMLSerializer().serializeToString(copy);
			const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + canvas.width + '" height="' + canvas.height +
				'" viewBox="0 0 ' + width + ' ' + height + '"><style>' + css +
				'</style><foreignObject width="100%" height="100%">' + markup + '</foreignObject></svg>';
			const image = new Image();
			image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
			await image.decode();
			const ctx = canvas.getContext("2d");
			if (!ctx) throw Error("图片太大，请改为导出 PDF。");
			ctx.drawImage(image, 0, 0);
			const url = canvas.toDataURL();
			if (!url.startsWith("data:image/png;")) throw Error("无法生成长图，请改为导出 PDF。");
			return url;
		}
		finally {
			copy.remove();
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet);
		}
	}

	async function save({ format, preview, text, request }) {
		if (!text.trim()) throw Error("笔记为空");
		for (const img of preview.querySelectorAll("img")) {
			if (!/^data:image\/(png|jpeg);base64,/.test(img.src)) throw Error("图表尚未载入，请检查附件后重试。");
			await img.decode();
		}
		const data = format === "pdf" ? tree(preview) : await png(preview);
		return request("export", { format, text: text.split("\n")[0].trim() || "笔记", data });
	}
	return { save };
})();
