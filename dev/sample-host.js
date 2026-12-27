/* Open content/graph.html?dev#full or ?dev#ego in a browser. */
(function () {
	const mode = location.hash.includes("ego") ? "ego" : "full";
	const name = "示例文库";
	const groups = [
		{ name: "图表示学习", color: "#6954e8" },
		{ name: "语义检索", color: "#079aba" },
		{ name: "知识推理", color: "#e44880" }
	];
	const read = { name: "已读", icon: "✓", color: "#16a34a", display: "ring" };
	const review = { name: "待复核", icon: "★", color: "#f59e0b", display: "ring" };
	const nodes = [
		["Lin", "Atlas", 2021, 0, "Lee, Alex", read],
		["Wang", "Nova", 2023, 0, "Lee, Alex", review],
		["Chen", "Orbit", 2023, 1, "Yu, Iris"],
		["Zhou", "Delta", 2025, 0, "Lee, Alex"],
		["Park", "Echo", 2022, 1, "Yu, Iris", read],
		["Bell", "Luna", 2024, 1, "Yu, Iris", review],
		["Liu", "Flux", 2025, 1],
		["Ma", "Aster", 2021, 2, "Kim, Jae", read],
		["Song", "Iris", 2022, 2, "Kim, Jae"],
		["Xu", "Halo", 2024, 2, "Kim, Jae", read],
		["Shen", "Pulse", 2025, 2],
		["Ito", "Wave", 2022, 0]
	].map(([author, shortTitle, year, group, collaborator, reading], i) => ({
		id: String(i + 1), first_author: author, title: shortTitle + " · " + groups[group].name,
		noteSummary: i === 0 ? "比较不同时间窗口下的主题变化。" : "",
		summarySource: i === 0 ? "atlas-note" : null,
		abstract: i === 0 ? "本文研究如何从论文之间的引用关系中识别研究方向。我们将论文表示为节点，将文献之间的关联表示为边，结合发表年份追踪主题的演化。通过比较不同时间窗口内的相邻节点，我们分析共同作者对研究方向之间联系的影响，并讨论缺失年份和稀疏关联对结果的影响。实验分别考察了分类规模、时间跨度与作者重名对结果稳定性的影响。我们进一步将同一文库按年份划分为训练集和测试集，检验早期的引用关系能否预测后续研究之间的联系。最后，我们分析了跨领域引用较少的主题，并给出若干需要人工核对的案例。" : i === 1 ? "本文考察语义检索中的跨领域迁移。" : "",
		tags: [groups[group].name], itemType: "conferencePaper",
		shortTitle, year, venue: ["ICML", "ACL", "KDD"][group], reading,
		authors: [author + ", An", collaborator].filter(Boolean), notes: [], group: groups[group].name
	}));
	nodes[0].notes.push("摘要：" + nodes[0].noteSummary);
	const edges = [
		[1, 12], [12, 2], [1, 2], [2, 4], [2, 3], [2, 10],
		[5, 3], [3, 6], [6, 7], [5, 6], [6, 4],
		[8, 9], [9, 10], [10, 11], [8, 10], [9, 5]
	].map(([a, b]) => ({
		source: String(a), target: String(b), directed: nodes[a - 1].year < nodes[b - 1].year
	}));
	const card = document.createElement("section");
	let timer, editing = false;
	card.id = "paper-preview";
	card.hidden = true;
	card.onmouseenter = () => clearTimeout(timer);
	const leavePreview = () => {
		clearTimeout(timer);
		if (!editing) timer = setTimeout(() => { card.hidden = true; }, 240);
	};
	card.onmouseleave = leavePreview;
	if (mode === "ego") document.body.append(card);
	window.CitationGraphPage.start({
		preview(id, top) {
			clearTimeout(timer);
			if (editing) return;
			window.CitationGraphPage.renderPreview(card, nodes.find(n => n.id === id), this, this.closePreview);
			card.style.right = "8px";
			card.style.top = Math.max(8, Math.min(top, innerHeight - card.offsetHeight - 8)) + "px";
		},
		leavePreview,
		closePreview: () => { if (!editing) card.hidden = true; },
		setPreviewEditing(value) {
			clearTimeout(timer);
			editing = value;
		},
		async saveNoteSummary(id, summarySource, previous, text) {
			const node = nodes.find(n => n.id === id);
			if (!summarySource || node?.summarySource !== summarySource || node.noteSummary !== previous) {
				throw new Error("笔记已更新，请刷新后再编辑。");
			}
			const noteSummary = text.trim().replace(/\r?\n/g, " ");
			node.noteSummary = noteSummary;
			node.notes = ["摘要：" + noteSummary];
			return { noteSummary, summarySource, notes: node.notes };
		},
		mode,
		getGraph: async () => JSON.stringify({ mode, name, focus: "2", nodes, edges, groups }),
		selectItem: console.log,
		openPDF: async () => false,
		openFull: () => location.assign("graph.html?dev&tab#full"),
		setHeight() {},
		log: console.log
	});
})();
