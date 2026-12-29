/* exported PaperDiscovery */
/* global Zotero */
"use strict";

var PaperDiscovery = (() => {
	const api = "https://api.openalex.org/works";
	const feed = "https://rss.arxiv.org/atom/";
	const calendar = "https://raw.githubusercontent.com/ccfddl/ccfddl.github.io/page/conference/allconf.json";
	const pref = "citationgraph.deadlineStars";
	const workID = link => /^https:\/\/openalex\.org\/(W\d+)$/.exec(link)?.[1];
	const doi = text => String(text || "").trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").match(/^10\.\d{4,9}\/[^\s?#]{1,400}$/)?.[0];
	const normalized = title => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
	const cache = new Map();

	async function read(url) {
		const previous = cache.get(url);
		if (previous && previous.until > Date.now()) return previous.response;
		const response = Zotero.HTTP.request("GET", url, {
			timeout: 20000, responseType: "text", noCache: true, errorDelayMax: 0
		}).then(xhr => {
			if (!xhr.responseText || xhr.responseText.length > 8_000_000) throw Error();
			if (url.startsWith(feed)) return arxiv(xhr.responseText);
			const data = JSON.parse(xhr.responseText);
			if (url === calendar) return deadlines(data);
			return data;
		}).catch(error => {
			cache.delete(url);
			throw Error(error.status === 429 ? "查询已达服务限额，请稍后重试。" : "无法读取数据，请检查网络、文献标识或稍后重试。");
		});
		if (cache.size >= 16) cache.delete(cache.keys().next().value);
		cache.set(url, { response, until: Date.now() + 600000 });
		return response;
	}

	function arxiv(xml) {
		if (/<!DOCTYPE/i.test(xml)) throw Error();
		const win = Zotero.getMainWindow();
		const doc = new win.DOMParser().parseFromString(xml, "application/xml");
		if (doc.documentElement.localName !== "feed") throw Error();
		const rows = [];
		for (const entry of doc.querySelectorAll("entry")) {
			const get = name => entry.getElementsByTagNameNS("*", name)[0]?.textContent.trim() || "";
			const id = /^oai:arXiv.org:(\d{4}\.\d{4,5})(?:v\d+)?$/.exec(get("id"))?.[1];
			if (!id || !get("title") || !["new", "cross"].includes(get("announce_type"))) continue;
			rows.push({
				title: get("title"), detail: get("published").slice(0, 10) + " · " + get("creator").slice(0, 300),
				abstract: get("summary").replace(/^[\s\S]*?\nAbstract:\s*/, "").slice(0, 4000),
				url: "https://arxiv.org/abs/" + id, identifier: "arXiv:" + id
			});
		}
		return rows;
	}

	function recommend(papers, rows) {
		const stop = new Set("the and for with from using via toward towards new this that through into based study analysis method methods approach learning model models".split(" "));
		const words = text => new Set((text.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) || []).filter(w => !stop.has(w)));
		const profile = new Map();
		for (const paper of papers.values()) {
			for (const token of words(paper.title + " " + paper.tags.join(" "))) {
				profile.set(token, (profile.get(token) || 0) + 1);
			}
		}
		return rows.map(row => {
			const title = words(row.title);
			const hits = [...words(row.title + " " + row.abstract)].filter(w => profile.has(w));
			const weight = w => Math.log1p(profile.get(w)) * (title.has(w) ? 3 : 1);
			hits.sort((a, b) => weight(b) - weight(a));
			return { ...row, score: hits.reduce((s, w) => s + weight(w), 0), reason: hits.slice(0, 5).join(" · ") };
		}).sort((a, b) => b.score - a.score);
	}

	function timestamp(value, zone) {
		if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return NaN;
		const wall = Date.parse(value.replace(" ", "T") + "Z");
		if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 19).replace("T", " ") !== value) return NaN;
		if (zone === "PT") {
			const pacific = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", hourCycle: "h23",
				year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
			for (const hours of [7, 8]) {
				const utc = wall + hours * 3600000;
				const p = Object.fromEntries(pacific.formatToParts(utc).map(part => [part.type, part.value]));
				if ([p.year, p.month, p.day].join("-") + " " + [p.hour, p.minute, p.second].join(":") === value) return utc;
			}
			return NaN;
		}
		const offset = zone === "AoE" ? -12 : zone === "UTC" ? 0 : Number(/^UTC([+-]\d{1,2})$/.exec(zone)?.[1]);
		return offset >= -12 && offset <= 14 ? wall - offset * 3600000 : NaN;
	}

	function deadlines(data) {
		const rows = [];
		for (const venue of data) {
			const rank = venue.rank?.ccf;
			if (!["A", "B", "C"].includes(rank)) continue;
			for (const conf of venue.confs) {
				for (const [i, round] of conf.timeline.entries()) {
					const due = timestamp(round.deadline, conf.timezone);
					if (!Number.isFinite(due) || due < Date.now()) continue;
					const label = round.comment || "第 " + (i + 1) + " 轮";
					const abstractDue = timestamp(round.abstract_deadline, conf.timezone);
					rows.push({
						title: [venue.title, conf.year, label].join(" · "), detail: venue.description,
						sub: venue.sub, rank, due, abstractDue: Number.isFinite(abstractDue) ? abstractDue : null,
						key: conf.id + "/" + i, url: /^https?:\/\/[^\s]+$/i.test(conf.link) ? conf.link : null
					});
				}
			}
		}
		return rows.sort((a, b) => a.due - b.due);
	}

	async function works(kind, seeds) {
		const records = await Promise.all(seeds.map(id => read(api + "/https://doi.org/" + encodeURIComponent(id)
			+ "?select=id,referenced_works,related_works")));
		const [first] = records;
		const target = workID(first.id);
		if (!target) throw Error("OpenAlex 未找到该论文。");
		let filter;
		if (kind === "citing") filter = "cites:" + target;
		else {
			const ids = kind === "similar" ? first.related_works : first.referenced_works;
			const overlap = new Set(records[1]?.referenced_works);
			const matches = ids.filter(id => kind !== "shared" || overlap.has(id)).map(workID).filter(Boolean);
			if (!matches.length) return [];
			filter = "openalex:" + matches.slice(0, 100).join("|");
		}
		const data = await read(api + "?filter=" + encodeURIComponent(filter)
			+ "&select=id,title,doi,publication_date,authorships&per_page=100&sort=publication_date:desc");
		return data.results.filter(row => workID(row.id) && row.title).map(row => ({
			title: row.title, detail: [row.publication_date, ...row.authorships.slice(0, 3).map(a => a.author.display_name)].filter(Boolean).join(" · "),
			identifier: doi(row.doi), url: row.id
		}));
	}

	function stars() {
		const saved = Zotero.Prefs.get(pref);
		return new Set(saved ? JSON.parse(saved) : []);
	}

	function session() {
		let results = [], generation = 0;
		return async (papers, kind, arg) => {
			if (kind === "open" || kind === "star" || kind === "import") {
				const rows = Array.isArray(arg) && arg.length <= 100 && arg.map(token => results.find(row => row.token === token));
				if (!rows?.length || rows.some(r => !r)) throw Error("结果已失效，请重新查询。");
				const [row] = rows;
				if (kind === "open" && row.url) return void Zotero.launchURL(row.url);
				if (kind === "star" && row.key) {
					const marked = stars();
					if (!marked.delete(row.key)) marked.add(row.key);
					Zotero.Prefs.set(pref, JSON.stringify([...marked]));
					return marked.has(row.key);
				}
				if (kind === "import" && rows.every(r => r.identifier)) {
					const text = rows.map(r => r.identifier).join("\n");
					if (typeof Zotero.CitationGraph?.openPaperImport === "function") {
						await Zotero.CitationGraph.openPaperImport(text);
						return "已打开导入窗口。";
					}
					Zotero.Utilities.Internal.copyTextToClipboard(text);
					return "已复制标识，可在 Zotero 中按标识符添加。";
				}
				throw Error("此操作不可用。");
			}
			const serial = ++generation;
			results = [];
			const titles = new Set([...papers.values()].map(p => normalized(p.title)));
			let rows;
			if (kind === "calendar") {
				const marked = stars();
				rows = (await read(calendar)).filter(row => row.due > Date.now()).map(row => ({ ...row, starred: marked.has(row.key) }));
			}
			else if (kind === "daily" && typeof arg === "string" && /^[a-z-]{2,12}(?:\.[A-Z]{2})?$/.test(arg)) {
				rows = recommend(papers, await read(feed + arg));
			}
			else if (["similar", "shared", "citing", "references"].includes(kind) && Array.isArray(arg)
				&& arg.length === (kind === "shared" ? 2 : 1) && new Set(arg).size === arg.length && arg.every(id => papers.has(id))) {
				const seeds = arg.map(id => {
					const item = Zotero.Items.get(Number(id));
					if (!item || item.deleted || item.libraryID !== papers.get(id).libraryID) throw Error("文献已变更，请刷新图谱。");
					return doi(item.getField("DOI"));
				});
				if (seeds.some(id => !id)) throw Error("所选论文缺少有效 DOI，请先补全题录。");
				if (new Set(seeds.map(id => id.toLowerCase())).size !== seeds.length) throw Error("两篇论文的 DOI 相同，请重新选择。");
				rows = await works(kind, seeds);
			}
			else throw Error("请检查分类代码或重新选择文献。");
			if (serial !== generation) throw Error("查询已取消。");
			results = rows.map((row, index) => ({ ...row, token: serial + "/" + index, known: !row.key && titles.has(normalized(row.title)) }));
			return results;
		};
	}
	return { session };
})();
