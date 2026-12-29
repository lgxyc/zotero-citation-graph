/* exported checkRealRecovery */
async function checkRealRecovery({ win, reader, pdf, wait, shot, record, click, scroll }) {
	const doc = reader._iframeWindow.document;
	const { IOUtils, PathUtils } = win;
	const folder = PathUtils.join(PathUtils.profileDir, "citation-graph-translations");
	const cache = PathUtils.join(folder, pdf.libraryID + "-" + pdf.key + "-0.json");
	const button = await wait(() => doc.querySelector("button.citation-graph-bilingual"), "translation button");
	await click(button);
	const page = () => doc.querySelector("#citation-graph-bilingual .cg-pages")?.firstElementChild;
	const error = await wait(() => page()?.querySelector(".cg-error")?.textContent, "read-only cache error", 190000);
	if (!error.includes("未能保存本地缓存") || await IOUtils.exists(cache)) throw Error(error);
	const panel = page().parentElement;
	if (panel.scrollTop) await scroll(panel, -panel.scrollTop);
	await shot("readonly");
	await record("readonly", error);
	// Restore write permission only on the empty directory created by the disposable runner.
	if (((await IOUtils.stat(folder)).permissions & 0o777) !== 0o500) throw Error("Unexpected cache permissions");
	await IOUtils.setPermissions(folder, 0o700);
	await click(page().querySelector(".cg-retry"));
	await wait(async () => !page()?.querySelector(".cg-error") && await IOUtils.exists(cache), "saved after retry", 190000);
	const { texts, lines } = await IOUtils.readJSON(cache);
	const rows = [...page().querySelectorAll(".cg-target")];
	if (!texts.length || rows.length !== texts.length || rows.some((row, i) => row.textContent !== lines[i])
		|| !lines.join("").includes("注意力") || !lines.join("").includes("41.8")) throw Error("Incomplete translation after retry");
	await shot("recovered");
	await record("recovered", { paragraphs: rows.length, language: "简体中文" });
	await click(button);
}
