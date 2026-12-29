/* exported MinerU */
/* global ChromeUtils, Zotero */

var MinerU = (() => {
	async function run(args) {
		const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
		const env = Subprocess.getEnvironment();
		const PATH = env.USERPROFILE ? env.PATH || env.Path
			: [env.HOME && env.HOME + "/.local/bin", env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(":");
		const command = await Subprocess.pathSearch(env.USERPROFILE ? "mineru.exe" : "mineru", { PATH });
		const process = await Subprocess.call({ command, arguments: [...args, "--json"] });
		const win = Zotero.getMainWindow();
		const timer = win.setTimeout(() => process.kill().catch(() => {}), 15000);
		try {
			let output = "", part;
			while ((part = await process.stdout.readString())) {
				output += part;
				if (output.length > 5000000) throw Error("MinerU 输出过大");
			}
			if ((await process.wait()).exitCode) throw Error("无法读取 MinerU 缓存");
			return JSON.parse(output);
		}
		finally {
			win.clearTimeout(timer);
			process.kill().catch(() => {});
		}
	}

	return {
		async pages(attachment, count) {
			const { IOUtils } = Zotero.getMainWindow();
			const hash = await IOUtils.computeHexDigest(await attachment.getFilePathAsync(), "sha256");
			const doc = await run(["show", "doc", hash]);
			if (doc.sha256 !== hash || !/^[a-f0-9]+$/i.test(doc.short_id) || (doc.page_count && doc.page_count !== count)) return null;
			const locator = "doc:" + doc.short_id + "/tier:advanced/page:all";
			const data = await run(["read", locator, "--limit", "1000000"]);
			if (data.sha256 !== hash || data.truncated || data.format !== "markdown") return null;
			const markers = [...data.content.matchAll(/^<!-- page (\d+)(?: of (\d+))? -->\r?$/gm)];
			if (!markers.length) return null;
			const pages = Array(count).fill("");
			let previous = 0;
			for (const [i, marker] of markers.entries()) {
				const number = Number(marker[1]);
				if (number <= previous || number > count || (marker[2] && Number(marker[2]) !== count)) return null;
				pages[number - 1] = data.content.slice(marker.index + marker[0].length, markers[i + 1]?.index).trim();
				previous = number;
			}
			return pages;
		}
	};
})();
