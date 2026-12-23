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
		shortTitle, year, venue: ["ICML", "ACL", "KDD"][group], reading,
		authors: [author + ", An", collaborator].filter(Boolean), notes: [], group: groups[group].name
	}));
	const edges = [
		[1, 12], [12, 2], [1, 2], [2, 4], [2, 3], [2, 10],
		[5, 3], [3, 6], [6, 7], [5, 6], [6, 4],
		[8, 9], [9, 10], [10, 11], [8, 10], [9, 5]
	].map(([a, b]) => ({
		source: String(a), target: String(b), directed: nodes[a - 1].year < nodes[b - 1].year
	}));
	window.CitationGraphPage.start({
		mode,
		getGraph: async () => JSON.stringify({ mode, name, focus: "2", nodes, edges, groups }),
		selectItem: console.log,
		openPDF: async () => false,
		openFull: () => location.assign("graph.html?dev&tab#full"),
		setHeight() {},
		log: console.log
	});
})();
