/* exported linkGeometry */
"use strict";

const linkGeometry = {
	haloOffset: 4.5,
	haloStroke: 2,
	// The line ends inside the base of the triangle so even thick lines leave its tip sharp.
	refX: 2,
	arrowSize(zoom, width) {
		return Math.max(6, width * 3.6, Math.min(13, 9 / zoom));
	},

	// Open a fan where several arrows arrive from almost the same direction.
	// Cut the circle at its widest gap so the angular order survives the ±π seam.
	incoming(links, target, radius, arrowSize) {
		const angles = new Map();
		const incoming = links.filter(l => l.directed && l.target === target)
			.map(link => ({ link, angle: Math.atan2(link.source.y - target.y, link.source.x - target.x) }))
			.sort((a, b) => a.angle - b.angle);
		if (incoming.length < 2) return angles;
		const turn = 2 * Math.PI;
		let cut = 0, widest = incoming[0].angle + turn - incoming.at(-1).angle;
		for (let i = 1; i < incoming.length; i++) {
			const gap = incoming[i].angle - incoming[i - 1].angle;
			if (gap > widest) { widest = gap; cut = i; }
		}
		for (const item of incoming.splice(0, cut)) {
			item.angle += turn;
			incoming.push(item);
		}

		const outer = radius + this.haloOffset + this.haloStroke / 2 + 3 + arrowSize;
		const step = Math.min(turn / incoming.length, 2 * Math.atan2(arrowSize * 0.5 + 1, outer));
		let left = -Infinity, right = Infinity;
		for (const item of incoming) {
			left = item.left = Math.max(item.angle, left + step);
		}
		for (const item of incoming.reverse()) {
			right = Math.min(item.angle, right - step);
			// Bound the bend even when the entire neighbourhood is on one side.
			const delta = (item.left + right) / 2 - item.angle;
			angles.set(item.link, item.angle + Math.max(-0.65, Math.min(0.65, delta)));
		}
		return angles;
	},

	path(link, sourceRadius, targetRadius, active, arrowSize, angle) {
		const { source: s, target: t } = link;
		const dx = t.x - s.x, dy = t.y - s.y, len = Math.hypot(dx, dy);
		const ring = this.haloOffset + this.haloStroke / 2;
		const start = sourceRadius + (s === active ? ring : 0) + 3;
		const end = targetRadius + (t === active ? ring : 0) + 3
			+ (link.directed ? arrowSize * (1 - this.refX / 8) : 0);
		if (!(len > start + end)) return null;

		const ux = dx / len, uy = dy / len;
		const bend = s.papers ? 0 : Math.min(10, (len - start - end) * 0.06);
		const sx = s.x + ux * start, sy = s.y + uy * start;
		const spread = Number.isFinite(angle);
		const vx = spread ? Math.cos(angle) : -ux, vy = spread ? Math.sin(angle) : -uy;
		const tx = t.x + vx * end, ty = t.y + vy * end;
		const handle = Math.min(55, (len - start - end) / 2);
		const cx = spread ? tx + vx * handle : (sx + tx) / 2 - uy * bend;
		const cy = spread ? ty + vy * handle : (sy + ty) / 2 + ux * bend;
		return `M${sx},${sy} Q${cx},${cy} ${tx},${ty}`;
	}
};
