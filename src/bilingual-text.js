/* exported BilingualText */
/* global MinerU */

var BilingualText = (() => {
	async function discover(pdf, count) {
		try {
			const hash = await pdf.attachmentHash;
			if (!hash) return null;
			const cached = await MinerU.pages(pdf, count);
			return cached && hash === await pdf.attachmentHash ? cached : null;
		}
		catch { return null; }
	}

	// Match specific publication boilerplate only at the page edges.
	const notice = /^(?:Authorized licensed use limited to:|Downloaded on .+ from IEEE Xplore|This article has been accepted for publication in IEEE|This is the author['’]s version which has not been fully edited|content may change prior to final publication|©\s*\d{4}\s+IEEE\b|Personal use is permitted, but republication|republication\/redistribution requires IEEE permission|see https?:\/\/(?:www\.)?ieee\.org\/publications\/rights)/i;

	function lines(chars) {
		const result = [];
		let line;
		for (const char of chars) {
			if (char.ignorable || !char.c) continue;
			const [x, y, right, top] = char.rect;
			const height = Math.max(1, top - y);
			const cy = (y + top) / 2;
			if (!line || Math.abs(cy - line.cy) > height * .8 || x - line.right > 1.5 * height
				|| line.height > 1.4 * height && /^[A-Z]$/.test(line.text.trim())) {
				line = { text: "", points: [], x, right, cy, height, end: false };
				result.push(line);
			}
			line.text += char.c + (char.spaceAfter ? " " : "");
			line.points.push([(x + right) / 2, cy]);
			line.right = Math.max(line.right, right);
			line.end = !!char.paragraphBreakAfter;
			if (line.end || char.lineBreakAfter) line = null;
		}
		return result.filter(row => row.text.trim());
	}

	// When the extractor interleaves columns, read each side top to bottom
	// between full-width titles, captions and other spanning blocks.
	function order(rows, box) {
		if (!box) return rows;
		const center = (box[0] + box[2]) / 2;
		const result = [];
		let start = 0;
		for (let end = 0; end <= rows.length; end++) {
			const span = rows[end];
			if (span && (span.x >= center || span.right <= center)) continue;
			const band = rows.slice(start, end);
			const left = band.filter(row => row.x < center);
			const right = band.filter(row => row.x >= center);
			if (left.length >= 2 && right.length >= 2 && right[0].cy >= left.at(-1).cy && left[0].cy >= right.at(-1).cy) {
				result.push(...left, ...right);
			}
			else result.push(...band);
			if (span) result.push(span);
			start = end + 1;
		}
		return result;
	}

	function paragraphs(chars, box) {
		const rows = lines(chars);
		const sizes = rows.map(row => row.height).sort((a, b) => a - b);
		const usual = sizes[Math.floor((sizes.length - 1) / 2)];
		const parts = [];
		let previous;
		for (const row of order(rows, box)) {
			const text = row.text.trim();
			const y = box && (row.cy - box[1]) / (box[3] - box[1]);
			if ((!box || y < .12 || y > .9) && notice.test(text)) continue;
			const heading = row.height > 1.15 * usual;
			const part = parts.at(-1);
			const dropCap = previous && /^[A-Z]$/.test(part.text) && /^[a-zA-Z]/.test(text)
				&& previous.height > row.height * 1.4 && Math.abs(previous.right - row.x) < row.height
				&& Math.abs(previous.cy - row.cy) < previous.height;
			const wrapped = previous && !heading && /^[a-z]/.test(text) && /[a-z]$/i.test(part.text)
				&& Math.abs(row.x - previous.x) < row.height && previous.cy - row.cy < 1.65 * row.height;
			const continuation = previous && (!previous.end || wrapped) && part.heading === heading
				&& previous.cy - row.cy <= row.height * 2 && previous.cy - row.cy > row.height * .3
				&& row.x < previous.right;
			if (!dropCap && !continuation) {
				parts.push({ text, points: row.points, heading, colors: [], translation: "" });
			}
			else {
				if (dropCap) part.heading = false;
				part.text += (dropCap || /[-‐]$/.test(part.text) ? "" : " ") + text;
				part.points.push(...row.points);
			}
			previous = row;
		}
		return parts;
	}

	function normalized(text) {
		return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{Sm}]/gu, "");
	}

	function page(chars, { markdown, viewBox } = {}) {
		const native = paragraphs(chars, viewBox);
		if (!markdown) return native;
		const blocks = [];
		for (const line of markdown.split(/\r?\n/)) {
			const text = line.trim();
			if (!text || /^<!--.*-->$|^!\[.*?\]\(.*\)$/.test(text) || notice.test(text)) {
				blocks.push(null);
				continue;
			}
			const heading = /^#{1,6}\s+/.test(text);
			const previous = blocks.at(-1);
			if (previous && !previous.heading && !heading) previous.text += " " + text;
			else blocks.push({ text: text.replace(/^#{1,6}\s+/, ""), heading, points: [], colors: [], translation: "" });
		}
		const cached = blocks.filter(Boolean);
		if (!cached.length) return native;
		if (!native.length) return cached;

		// MinerU's local Markdown has no geometry. Keep the native blocks if
		// a cache omits text or would associate it with an ambiguous location.
		const source = native.map(part => normalized(part.text));
		const full = source.join("");
		let start = 0, offset = 0, i = 0;
		for (const block of cached) {
			const key = normalized(block.text);
			if (!key || !full.startsWith(key, start)) return native;
			const end = start + key.length;
			while (offset < end) {
				const length = source[i].length;
				if (!length) return native;
				const points = native[i].points;
				const scale = points.length / length;
				const from = Math.max(0, Math.floor((start - offset) * scale));
				block.points.push(...points.slice(from, Math.ceil((end - offset) * scale)));
				if (offset + length > end) break;
				offset += length;
				i++;
			}
			start = end;
		}
		return start === full.length ? cached : native;
	}
	return { discover, page, lines, order };
})();
