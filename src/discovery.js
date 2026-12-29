/* exported PaperDiscovery */
/* global Zotero, PaperImport, PaperChat */
"use strict";

var PaperDiscovery = (() => {
	const api = "https://api.openalex.org/works";
	const feed = "https://rss.arxiv.org/atom/";
	const calendar = "https://raw.githubusercontent.com/ccfddl/ccfddl.github.io/page/conference/allconf.json";
	const pref = "citationgraph.deadlineStars";
	const workID = link => /^https:\/\/openalex\.org\/(W\d+)$/.exec(link)?.[1];
	const doi = text => String(text || "").trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").match(/^10\.\d{4,9}\/[^\s?#]{1,400}$/)?.[0];
	const normalized = title => title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
	const hf = "https://huggingface.co/api/daily_papers?";
	const short = (s, n = 500) => typeof s === "string" ? s.trim().slice(0, n) : "";
	const iso = date => date.toISOString().slice(0, 10);
	const arxivID = value => /^(?:https?:\/\/arxiv\.org\/(?:abs|pdf|html)\/|arxiv:|10\.48550\/arxiv\.)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i.exec(value)?.[1];

	function webLink(url) {
		if (typeof url !== "string" || !/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#][^\s\\]*)?$/i.test(url)) return "";
		try {
			const parsed = new (Zotero.getMainWindow().URL)(url);
			return parsed.href;
		}
		catch { return ""; }
	}

	async function read(url, job) {
		if (job.stopped) throw Error("查询已取消。");
		const previous = job.cache.get(url);
		if (previous?.until > Date.now()) return previous.data;
		let abort;
		try {
			const xhr = await Zotero.HTTP.request("GET", url, {
				timeout: 20000, responseType: "text", noCache: true, errorDelayMax: 0, noRetryOnThrottle: true,
				cancellerReceiver(cancel) {
					abort = cancel;
					if (job.stopped) cancel();
					else job.active.add(cancel);
				}
			});
			if (job.stopped || !xhr.responseText || xhr.responseText.length > 8_000_000) throw Error();
			const data = url.startsWith(feed) ? arxiv(xhr.responseText) : JSON.parse(xhr.responseText);
			if (url.startsWith(hf) && !Array.isArray(data) || url.startsWith(api + "?") && !Array.isArray(data?.results)) throw Error();
			if (job.cache.size >= 16) job.cache.delete(job.cache.keys().next().value);
			job.cache.set(url, { data, until: Date.now() + 600000 });
			return data;
		}
		catch (error) {
			if (job.stopped) throw Error("查询已取消。");
			throw Error(error.status === 429 ? "查询已达服务限额，请稍后重试。" : "无法读取数据，请检查网络、文献标识或稍后重试。");
		}
		finally { job.active.delete(abort); }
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
				title: short(get("title"), 1000), authors: get("creator").split(", ").filter(Boolean),
				date: get("published").slice(0, 10), pdf: "https://arxiv.org/pdf/" + id,
				detail: get("published").slice(0, 10) + " · " + get("creator").slice(0, 300),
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
			for (const token of words(paper.title + " " + (paper.tags || []).join(" ") + " " + short(paper.abstract, 4000))) {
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
						key: conf.id + "/" + i, url: webLink(conf.link)
					});
				}
			}
		}
		return rows.sort((a, b) => a.due - b.due);
	}

	function stars() {
		const saved = Zotero.Prefs.get(pref);
		return new Set(saved ? JSON.parse(saved) : []);
	}

	function periodKey(period, date) {
		if (period === "trending") return "sort=trending";
		if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || iso(new Date(date)) !== date) throw Error("请选择有效日期。");
		if (period === "date") return "date=" + date;
		if (period === "month") return "month=" + date.slice(0, 7);
		if (period !== "week") throw Error("请选择榜单。");
		const thursday = new Date(date);
		thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
		const year = thursday.getUTCFullYear();
		const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / 604800000);
		return "week=" + year + "-W" + String(week).padStart(2, "0");
	}

	async function ranking(job, key, page = 0) {
		const items = await read(hf + key + "&limit=50&p=" + page, job);
		const rows = [];
		for (const { paper } of items) {
			if (!/^\d{4}\.\d{4,5}$/.test(paper?.id) || !short(paper.title)) continue;
			const votes = Number.isSafeInteger(paper.upvotes) ? paper.upvotes : 0;
			const date = short(paper.publishedAt, 10);
			const authors = (paper.authors || []).map(a => short(a.name)).filter(Boolean);
			rows.push({
				title: short(paper.title, 1000), date, votes, authors,
				detail: [date, votes + " 票", ...authors.slice(0, 3)].filter(Boolean).join(" · "),
				abstract: short(paper.summary, 12000), identifier: "arXiv:" + paper.id,
				url: "https://huggingface.co/papers/" + paper.id, pdf: "https://arxiv.org/pdf/" + paper.id,
				code: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(paper.githubRepo) ? paper.githubRepo : ""
			});
		}
		return { rows, next: items.length === 50 ? j => ranking(j, key, page + 1) : null };
	}

	function unpack(index) {
		const words = [];
		for (const [word, positions] of Object.entries(index || {})) {
			if (!Array.isArray(positions)) continue;
			for (const pos of positions) if (Number.isInteger(pos) && pos >= 0 && pos < 4000) words[pos] = word.slice(0, 300);
		}
		return short(words.join(" "), 12000);
	}

	function work(row, sources) {
		const authors = (row.authorships || []).map(a => short(a.author?.display_name)).filter(Boolean);
		const identifier = doi(row.doi);
		const date = short(row.publication_date, 10);
		const citations = Number.isSafeInteger(row.cited_by_count) ? row.cited_by_count : 0;
		const cited = sources ? [...new Set((row.referenced_works || []).map(id => sources.get(workID(id))).filter(Boolean))] : [];
		return {
			title: short(row.title, 1000), date, authors, identifier, url: row.id, citations, cited,
			itemType: row.type === "article" && row.primary_location?.source?.type === "journal" ? "journalArticle"
				: row.type === "preprint" ? "preprint" : "document",
			venue: short(row.primary_location?.source?.display_name),
			detail: [date, "被引 " + citations, ...authors.slice(0, 3)].filter(Boolean).join(" · "),
			abstract: unpack(row.abstract_inverted_index), pdf: webLink(row.best_oa_location?.pdf_url),
			original: webLink(row.best_oa_location?.landing_page_url) || (identifier && "https://doi.org/" + identifier)
		};
	}

	async function works(job, param, sources, cursor = "*") {
		const data = await read(api + "?" + param + "&select=id,title,doi,publication_date,authorships,abstract_inverted_index,best_oa_location,cited_by_count,type,primary_location"
			+ (sources ? ",referenced_works" : "") + "&per_page=50&cursor=" + encodeURIComponent(cursor), job);
		const next = data.meta?.next_cursor;
		return {
			rows: data.results.filter(row => workID(row.id) && short(row.title)).map(row => work(row, sources)),
			next: next && next !== cursor && data.results.length ? j => works(j, param, sources, next) : null
		};
	}

	function byFilter(filter) {
		return "filter=" + encodeURIComponent(filter) + "&sort=publication_date:desc";
	}

	async function references(job, ids) {
		const result = await works(job, byFilter("openalex:" + ids.slice(0, 50).join("|")));
		return { rows: result.rows, next: ids.length > 50 ? j => references(j, ids.slice(50)) : null };
	}

	async function related(job, kind, seeds) {
		const records = await Promise.all(seeds.map(id => read(api + "/https://doi.org/" + encodeURIComponent(id)
			+ "?select=id,referenced_works,related_works", job)));
		const [first] = records;
		const target = workID(first.id);
		if (!target) throw Error("OpenAlex 未找到该论文。");
		if (kind === "citing") return works(job, byFilter("cites:" + target));
		const ids = kind === "similar" ? first.related_works : first.referenced_works;
		const overlap = new Set(records[1]?.referenced_works);
		const matches = ids.filter(id => kind !== "shared" || overlap.has(id)).map(workID).filter(Boolean);
		return matches.length ? references(job, matches) : { rows: [] };
	}

	function scopeIndex(papers) {
		const titles = new Set(), seeds = new Map();
		for (const [id, p] of papers) {
			const item = Zotero.Items.get(Number(id));
			if (!item || item.deleted || item.libraryID !== p.libraryID) continue;
			titles.add(normalized(p.title));
			const key = doi(item.getField("DOI"))?.toLowerCase();
			const preprint = arxivID(p.url);
			if (key) seeds.set(key, p.title);
			else if (preprint) seeds.set("10.48550/arxiv." + preprint, p.title);
		}
		return { seeds, titles, skipped: papers.size - seeds.size };
	}

	// Match returned reference IDs locally. Never send titles, abstracts or collection names.
	async function recent(job, scope, days) {
		const entries = [...scope.seeds.keys()];
		if (!entries.length) throw Error("当前图谱没有可查询的 DOI 或 arXiv 链接。");
		const groups = [];
		for (const id of entries) {
			if (!groups.length || groups.at(-1).length >= 40 || groups.at(-1).join("|").length + id.length > 1400) groups.push([]);
			groups.at(-1).push(id);
		}
		const sources = new Map();
		for (const group of groups) {
			const data = await read(api + "?filter=" + encodeURIComponent("doi:" + group.join("|")) + "&select=id,doi&per_page=100", job);
			for (const row of data.results) {
				const title = scope.seeds.get(doi(row.doi)?.toLowerCase());
				if (workID(row.id) && title) sources.set(workID(row.id), title);
			}
		}
		const note = "已匹配 " + sources.size + " / " + entries.length + " 个标识，跳过 " + scope.skipped + " 篇无标识或重复条目。";
		if (!sources.size) return { rows: [], note };
		const start = iso(new Date(Date.now() - days * 86400000));
		const ids = [...sources.keys()];
		async function batch(j, offset, resume) {
			const page = resume ? await resume(j) : await works(j,
				byFilter("cites:" + ids.slice(offset, offset + 50).join("|") + ",from_publication_date:" + start), sources);
			return { rows: page.rows.filter(row => row.cited.length), note,
				next: page.next ? next => batch(next, offset, page.next) : offset + 50 < ids.length ? next => batch(next, offset + 50) : null };
		}
		return batch(job, 0);
	}

	async function query(job, papers, scope, kind, arg) {
		if (kind === "calendar") {
			const marked = stars();
			return { rows: deadlines(await read(calendar, job)).map(row => ({ ...row, starred: marked.has(row.key) })) };
		}
		if (kind === "daily" && typeof arg === "string" && /^[a-z-]{2,12}(?:\.[A-Z]{2})?$/.test(arg)) {
			return { rows: recommend(papers, await read(feed + arg, job)) };
		}
		if (kind === "popular") return ranking(job, periodKey(arg?.period, arg?.date));
		if (kind === "recent" && [7, 30, 90, 365].includes(arg)) return recent(job, scope, arg);
		if (kind === "search" && typeof arg === "string" && short(arg) && arg.length <= 300) {
			return works(job, "search=" + encodeURIComponent(arg.trim()));
		}
		if (["similar", "shared", "citing", "references"].includes(kind) && Array.isArray(arg)
			&& arg.length === (kind === "shared" ? 2 : 1) && new Set(arg).size === arg.length && arg.every(id => papers.has(id))) {
			const seeds = arg.map(id => {
				const item = Zotero.Items.get(Number(id));
				if (!item || item.deleted || item.libraryID !== papers.get(id).libraryID) throw Error("文献已变更，请刷新图谱。");
				const preprint = arxivID(papers.get(id).url);
				return doi(item.getField("DOI")) || (preprint ? "10.48550/arxiv." + preprint : null);
			});
			if (seeds.some(id => !id)) throw Error("所选论文缺少有效 DOI 和 arXiv 链接，请先补全题录。");
			if (new Set(seeds.map(id => id.toLowerCase())).size !== seeds.length) throw Error("两篇论文的 DOI 相同，请重新选择。");
			return related(job, kind, seeds);
		}
		throw Error("请检查关键词、分类代码或重新选择文献。");
	}

	function session() {
		const cache = new Map();
		const results = new Map();
		let generation = 0, next, job, scope;
		function stop() {
			if (!job) return;
			job.stopped = true;
			for (const abort of job.active) abort();
			job = null;
		}
		function cancel() {
			stop();
			cache.clear();
			results.clear();
			scope = next = null;
			generation++;
		}
		function selected(arg) {
			const rows = Array.isArray(arg) && arg.length <= 100 && arg.map(token => results.get(token));
			if (!rows?.length || rows.some(r => !r || r.key) || new Set(arg).size !== rows.length) throw Error("结果已失效，请重新查询。");
			return rows;
		}
		async function discover(papers, kind, arg) {
			if (kind === "cancel") return stop();
			if (kind === "close") return cancel();
			if (["open", "pdf", "code", "original", "star"].includes(kind)) {
				const row = Array.isArray(arg) && arg.length === 1 && results.get(arg[0]);
				if (!row) throw Error("结果已失效，请重新查询。");
				if (kind !== "star") {
					const url = row[kind === "open" ? "url" : kind];
					if (url) return void Zotero.launchURL(url);
				}
				else if (row.key) {
					const marked = stars();
					if (!marked.delete(row.key)) marked.add(row.key);
					Zotero.Prefs.set(pref, JSON.stringify([...marked]));
					return marked.has(row.key);
				}
				throw Error("此操作不可用。");
			}
			if (kind === "import") {
				const rows = selected(arg);
				PaperImport.candidates(Zotero.getMainWindow(), rows);
				return "已打开导入预览。请核对目标文库和题录后确认保存。";
			}
			stop();
			const active = job = { active: new Set(), cache };
			if (kind === "screen") {
				const rows = selected(arg?.tokens);
				if (!short(arg.question) || arg.question.length > 2000) throw Error("请填写筛选问题，最多 2000 字。");
				const controller = new (Zotero.getMainWindow().AbortController)();
				active.active.add(() => controller.abort());
				const report = await PaperChat.screenDiscovery(rows.map(({ title, abstract }) => ({ title, abstract })), arg.question, controller.signal);
				if (active.stopped) throw Error("筛选已取消。");
				return report;
			}
			let page;
			if (kind === "more") {
				if (!next) throw Error("没有下一页。");
				page = await next(active);
			}
			else {
				generation++;
				results.clear();
				next = null;
				scope = scopeIndex(papers);
				page = await query(active, papers, scope, kind, arg);
			}
			if (active.stopped) throw Error("查询已取消。");
			next = page.next;
			const seen = new Map([...results.values()].map(r => [r.identity, r]));
			for (const row of page.rows) {
				const id = arxivID(row.identifier);
				const key = id ? "10.48550/arxiv." + id : row.identifier?.toLowerCase();
				const identity = row.key || key || row.url;
				const previous = seen.get(identity);
				if (previous) {
					if (row.cited?.length) previous.cited = [...new Set([...previous.cited, ...row.cited])];
					continue;
				}
				const match = row.key ? "" : scope.seeds.has(key) ? (id ? "arXiv 编号相同" : "DOI 相同")
					: scope.titles.has(normalized(row.title)) ? "题名相同，需核对" : "";
				const token = generation + "/" + results.size;
				const entry = { ...row, token, known: !!match, match, identity };
				results.set(token, entry);
				seen.set(identity, entry);
			}
			return { rows: [...results.values()], more: !!next, note: page.note || "" };
		}
		discover.cancel = cancel;
		return discover;
	}
	return { session };
})();
