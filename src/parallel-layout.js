/* exported ParallelLayout */

var ParallelLayout = (() => {
	function lines(chars) {
		const rows = [];
		let row;
		for (let i = 0; i < chars.length; i++) {
			const char = chars[i];
			if (char.ignorable || !char.c) {
				if (row && char.lineBreakAfter) {
					row.join = /[-‐\u00ad]/u.test(char.c);
					row = null;
				}
				continue;
			}
			const rect = char.inlineRect || char.rect;
			if (!rect || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
			const [x, y, right, top] = rect;
			const height = Math.max(1, top - y);
			const cy = (y + top) / 2;
			if (!row || Math.abs(cy - row.cy) > height * .8 || x - row.rect[2] > 1.5 * height) {
				row = { start: i, text: "", rect: [x, y, right, top], cy, height, math: 0 };
				rows.push(row);
			}
			const r = row.rect;
			r[0] = Math.min(r[0], x);
			r[1] = Math.min(r[1], y);
			r[2] = Math.max(r[2], right);
			r[3] = Math.max(r[3], top);
			row.text += char.c + (char.spaceAfter ? " " : "");
			if (/CM(?:MI|SY|EX)|Math|Symbol/i.test(char.fontName)) row.math++;
			row.end = char.paragraphBreakAfter;
			if (row.end || char.lineBreakAfter) row = null;
		}
		for (const line of rows) line.text = line.text.trim();
		return rows.filter(line => line.text);
	}

	// Keep spanning rows in place, reading each column within a band before the next.
	function order(rows, box) {
		if (!box) return rows;
		const center = (box[0] + box[2]) / 2;
		const result = [];
		let start = 0;
		for (let end = 0; end <= rows.length; end++) {
			const span = rows[end];
			if (span && (span.rect[0] >= center || span.rect[2] <= center)) continue;
			const band = rows.slice(start, end);
			const left = band.filter(row => row.rect[0] < center);
			const right = band.filter(row => row.rect[0] >= center);
			if (left.length >= 2 && right.length >= 2 && right[0].cy >= left.at(-1).cy && left[0].cy >= right.at(-1).cy) {
				result.push(...left, ...right);
			}
			else result.push(...band);
			if (span) result.push(span);
			start = end + 1;
		}
		return result;
	}

	function kindOf(row, usual) {
		const { text, math, height } = row;
		if (math > text.length / 2 || /[=∫∑∏√≠≤≥∈⇔≈∇]/u.test(text)
			&& !/\p{Script=Han}{2}|[a-zA-Z]{5}/u.test(text)) return "formula";
		return height > 1.15 * usual ? "heading" : "text";
	}

	function connects(prev, row) {
		const gap = (prev.cy - row.cy) / row.height;
		if (gap < .3 || gap > 2 || row.rect[0] >= prev.rect[2] || row.rect[2] <= prev.rect[0]) return false;
		if (!prev.end) return true;
		// OCR can mark every wrapped line as a paragraph.
		return gap < 1.65 && Math.abs(row.rect[0] - prev.rect[0]) < row.height
			&& /[a-z]$/i.test(prev.text) && /^[a-z]/.test(row.text);
	}

	function separator(previous, row) {
		if (previous.join || /[-‐]$/u.test(previous.text)) return "";
		return /\p{Script=Han}$/u.test(previous.text) && /^\p{Script=Han}/u.test(row.text) ? "" : " ";
	}

	function figureAbove(row, previous, box) {
		if (!box || !/^(?:Fig(?:ure)?\.?\s*\d+|图\s*\d+)\s*[:.：]/i.test(row.text)) return null;
		const [x,, right, top] = row.rect;
		const center = (box[0] + box[2]) / 2;
		const leftEdge = x > center ? center : box[0];
		const rightEdge = right < center ? center : box[2];
		const upper = previous && previous.rect[0] < rightEdge && previous.rect[2] > leftEdge
			? previous.rect[1] : box[3];
		return upper - top > 5 * row.height ? [leftEdge, top, rightEdge, upper] : null;
	}

	async function page(view, pageIndex) {
		await view._ensureBasicPageData(pageIndex);
		const { chars, viewBox } = view._pdfPages[pageIndex];
		const rows = order(lines(chars), viewBox);
		const sizes = rows.map(row => row.height).sort((a, b) => a - b);
		const usual = sizes[Math.floor((sizes.length - 1) / 2)];
		const blocks = [];
		let previous;
		for (const row of rows) {
			const id = pageIndex + "-" + row.start;
			const crop = figureAbove(row, previous, viewBox);
			if (crop) blocks.push({ id: id + "-figure", pageIndex, text: row.text, rects: [crop], kind: "figure", continues: false });
			const kind = kindOf(row, usual);
			const part = blocks.at(-1);
			if (previous && part.kind === kind && kind !== "formula" && connects(previous, row)) {
				part.text += separator(previous, row) + row.text;
				part.rects.push(row.rect);
			}
			else {
				const continues = pageIndex > 0 && !previous && kind === "text" && /^[a-z]/.test(row.text);
				blocks.push({ id, pageIndex, text: row.text, rects: [row.rect], kind, continues });
			}
			previous = row;
		}
		return blocks;
	}

	function nearest(blocks, x, y) {
		let nearestBlock = null;
		let distance = Infinity;
		for (const block of blocks) {
			for (const [left, bottom, right, top] of block.rects) {
				const dx = Math.max(0, left - x, x - right);
				const dy = Math.max(0, bottom - y, y - top);
				const d = dx * dx + dy * dy;
				if (d < distance) {
					distance = d;
					nearestBlock = block;
				}
			}
		}
		return nearestBlock;
	}

	return { page, nearest };
})();
