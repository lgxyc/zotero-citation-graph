/* global Services, Components, Zotero, realInput */
/* exported checkRealSettings */
async function checkRealSettings({ win, wait, shot, record }) {
	async function open() {
		// On macOS the application menu handles Command-comma before DOM key events.
		win.windowUtils.sendNativeKeyEvent(0, 0x2B, Components.interfaces.nsIDOMWindowUtils.NATIVE_MODIFIER_COMMAND_LEFT, ",", ",", null);
		const prefs = await wait(() => Services.wm.getMostRecentWindow("zotero:pref"), "Zotero settings");
		const controls = realInput(prefs);
		const { click } = controls;
		const doc = prefs.document;
		const pane = await wait(() => [...doc.querySelectorAll("#prefs-navigation richlistitem")].find(node => node.value === Zotero.CitationGraph._prefPaneID), "workspace pane");
		await click(pane);
		const rules = await wait(() => doc.querySelector("#cg-rules fieldset")?.parentNode, "reading rules");
		const action = label => click([...doc.querySelectorAll("#cg-actions button")].find(button => button.textContent === label));
		const close = async () => {
			await controls.key("w", { metaKey: true });
			await wait(() => prefs.closed, "closed Zotero settings");
		};
		return { ...controls, doc, prefs, rules, action, close };
	}
	const { doc, prefs, rules, action, key, type, click, close } = await open();
	const last = () => rules.lastElementChild;
	const feedback = () => doc.querySelector("#cg-feedback").textContent;
	await shot("preferences", prefs);
	await action("新增状态");
	await type("Discussion");
	await wait(() => last().querySelector("legend").textContent.includes("Discussion"), "rule preview");
	await action("保存阅读设置");
	await wait(() => feedback().includes("操作失败"), "reject incomplete reading rule");
	async function choose(option, prefix) {
		const select = last().querySelector("option[value=" + option + "]").parentNode;
		await click(last().querySelector("input"));
		for (let i = 0; i < 15 && doc.activeElement !== select; i++) await key("Tab");
		if (doc.activeElement !== select) throw Error("Cannot focus " + option + " from " + doc.activeElement.outerHTML.slice(0, 100));
		await type(prefix);
		await wait(() => last().querySelector("option[value=" + option + "]").parentNode.value === option, "selected " + option);
	}
	await choose("field", "条");
	await choose("contains", "包");
	const value = last().lastElementChild.querySelector("input");
	await click(value);
	await type("Attention");
	await action("保存阅读设置");
	await wait(() => feedback().startsWith("已保存"), "saved reading settings");
	await shot("reading-rule", prefs);
	await action("恢复初始配置");
	await wait(() => rules.querySelectorAll("fieldset").length === 3 && feedback().includes("尚未保存"), "draft reset");
	await close();
	const reopened = await open();
	const state = reopened.rules.lastElementChild;
	const choice = option => state.querySelector("option[value=" + option + "]")?.parentNode.value;
	if (state.querySelector("input").value !== "Discussion" || choice("field") !== "field" ||
		choice("title") !== "title" || choice("contains") !== "contains" ||
		state.lastElementChild.querySelector("input").value !== "Attention") throw Error("Reading rule did not persist");
	await reopened.close();
	await record("reading-settings", { name: "Discussion", field: "title", operator: "contains", value: "Attention", invalidRejected: true, restored: true });
}
