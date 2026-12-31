/* exported ParallelLayout */

var ParallelLayout = (() => {
	function lines(chars, box) {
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
			// Zotero marks vertical label boundaries. Their character advances are along Y.
			const vertical = char.rotation === 90 || char.rotation === 270;
			if (!row || vertical !== row.vertical || (!vertical && (Math.abs(cy - row.cy) > height * .8 || x - row.rect[2] > 1.5 * height))) {
				row = { start: i, text: "", rect: [x, y, right, top], cy, height, math: 0, vertical, size: char.fontSize || height };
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
		return rows.filter(line => {
			if (!line.text) return false;
			if (!box || !line.vertical || !/^arXiv:\s*\d/i.test(line.text)) return true;
			const margin = (box[2] - box[0]) * .1;
			return line.rect[2] > box[0] + margin && line.rect[0] < box[2] - margin;
		});
	}

	function crop(rows, kind) {
		const rect = rows[0].rect.slice();
		for (const { rect: [x, y, right, top] } of rows) {
			rect[0] = Math.min(rect[0], x);
			rect[1] = Math.min(rect[1], y);
			rect[2] = Math.max(rect[2], right);
			rect[3] = Math.max(rect[3], top);
		}
		return { ...rows[0], text: rows.map(row => row.text).join(" "), rect, kind };
	}

	// A symbolic table may have no numeric cells. Look for repeated column positions
	// below its caption while the rows are still in native PDF order.
	function tableBelow(rows, caption) {
		const sameLine = (a, b) => b && Math.abs(a.cy - b.cy) < a.height * .4;
		let start = caption + 1;
		while (start < rows.length && start <= caption + 6 && !sameLine(rows[start], rows[start + 1])) start++;
		if (start > caption + 6 || start >= rows.length) return null;
		let end = start, previous, matches = 0;
		for (let i = start; i < rows.length;) {
			const line = rows[i];
			if (line.vertical || Math.abs(line.cy - rows[i - 1].cy) > line.height * 6) break;
			let next = i + 1;
			while (sameLine(line, rows[next])) next++;
			if (next - i > 1) {
				const cells = rows.slice(i, next);
				if (previous && cells.filter(({ rect: [x,, right] }) => previous.some(({ rect }) =>
					Math.abs(x - rect[0]) < line.height || Math.abs(x + right - rect[0] - rect[2]) < line.height * 2
				)).length >= 3) matches++;
				previous = cells;
				end = next;
			}
			else if (!cell(line) || i > end + 1) break;
			i = next;
		}
		return matches >= 2 ? { start, end } : null;
	}

	// Recognize cells before column sorting, which would scatter a table across both columns.
	function regions(rows) {
		const result = [];
		for (let i = 0; i < rows.length;) {
			const first = rows[i];
			let end = i + 1;
			const table = /^(?:Table|表)\s*\d+\s*[:.：]/i.test(first.text) && tableBelow(rows, i);
			if (table) {
				result.push(...rows.slice(i, table.start), crop(rows.slice(table.start, table.end), "figure"));
				end = table.end;
			}
			else if (first.vertical) {
				while (rows[end]?.vertical) {
					const [x, y, right, top] = rows[end].rect;
					const prev = rows[end - 1].rect;
					const gap = Math.max(prev[1] - top, y - prev[3], x - prev[2]);
					if (gap > 14 * (right - x)) break;
					end++;
				}
				result.push(crop(rows.slice(i, end), "figure"));
			}
			else if (equation(first)) {
				while (rows[end] && Math.abs(rows[end].cy - first.cy) < first.height
					&& rows[end].text.length < 20) end++;
				result.push(crop(rows.slice(i, end), "formula"));
			}
			else if (cell(first)) {
				let pairs = 0;
				while (rows[end] && cell(rows[end])) {
					const distance = Math.abs(rows[end].cy - rows[end - 1].cy);
					if (distance > 6 * rows[end].height) break;
					if (distance < .4 * rows[end].height) pairs++;
					end++;
				}
				const band = rows.slice(i, end);
				const numeric = band.filter(row => /^\s*[-+−]?\d/.test(row.text)).length;
				if (pairs >= 4 && pairs > band.length / 3 && numeric >= 4) result.push(crop(band, "figure"));
				else result.push(...band);
			}
			else result.push(first);
			i = end;
		}
		return result;
	}

	function equation(row) {
		return row.math >= 2 && row.text.includes("=") && row.text.length < 55
			&& (row.text.match(/[a-zA-Z]{4,}/g) || []).length <= 2;
	}

	function cell(row) {
		return !row.vertical && !equation(row) && row.text.length <= 45
			&& !/^(?:Table|Figure|Fig\.|图|表)\s*\d|[.。！？!?]$/i.test(row.text);
	}

	// Keep spanning rows in place, reading each column within a band before the next.
	function order(rows, box) {
		if (!box) return rows;
		const center = (box[0] + box[2]) / 2;
		const result = [];
		let start = 0;
		for (let end = 0; end <= rows.length; end++) {
			const span = rows[end];
			if (span && !span.vertical && span.kind !== "figure" && (span.rect[0] >= center || span.rect[2] <= center)) continue;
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
		if (row.kind) return row.kind;
		const { text, math, size } = row;
		if (math > text.length / 2 || /[=∫∑∏√≠≤≥∈⇔≈∇]/u.test(text)
			&& !/\p{Script=Han}{2}|[a-zA-Z]{5}/u.test(text)) return "formula";
		return size > 1.15 * usual ? "heading" : "text";
	}

	function connects(prev, row) {
		const gap = (prev.cy - row.cy) / row.height;
		if (gap < .3 || gap > 2 || row.rect[0] >= prev.rect[2] || row.rect[2] <= prev.rect[0]) return false;
		if (!prev.end) return true;
		// PDF.js sometimes inserts paragraph breaks before centered continuation lines.
		const centered = Math.abs(row.rect[0] + row.rect[2] - prev.rect[0] - prev.rect[2]) < row.height * 2;
		const aligned = Math.abs(row.rect[0] - prev.rect[0]) < row.height;
		return gap < 1.65 && (aligned || centered) && /[a-z]$/i.test(prev.text)
			&& (/^[a-z]/.test(row.text) || (centered && !aligned && /^[A-Z]/.test(row.text)));
	}

	function separator(previous, row) {
		if (previous.join || /[-‐]$/u.test(previous.text)) return "";
		return /\p{Script=Han}$/u.test(previous.text) && /^\p{Script=Han}/u.test(row.text) ? "" : " ";
	}

	function figureAbove(row, previous, box) {
		if (!box || previous?.kind === "figure" || !/^(?:Fig(?:ure)?\.?\s*\d+|图\s*\d+)\s*[:.：]/i.test(row.text)) return null;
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
		const rows = order(regions(lines(chars, viewBox)), viewBox);
		const sizes = rows.map(row => row.size).sort((a, b) => a - b);
		const usual = sizes[Math.floor((sizes.length - 1) / 2)];
		const blocks = [];
		let previous;
		for (const row of rows) {
			const id = pageIndex + "-" + row.start;
			const crop = figureAbove(row, previous, viewBox);
			if (crop) blocks.push({ id: id + "-figure", pageIndex, text: row.text, rects: [crop], kind: "figure", continues: false });
			const kind = kindOf(row, usual);
			const part = blocks.at(-1);
			if (previous && part.kind === kind && (kind === "text" || kind === "heading") && connects(previous, row)) {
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
