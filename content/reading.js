"use strict";

globalThis.CGReading = {
	defaults() {
		return {
			multiple: false,
			fallback: "unread",
			states: [
				["read", "已读", "#15803d"],
				["reading", "正在阅读", "#d97706"],
				["unread", "未读", "#64748b"]
			].map(([id, name, color]) => ({
				id, name, color, icon: "", match: "all",
				display: id === "unread" ? "none" : "ring",
				conditions: id === "unread" ? [] : [
					{ source: "tag", field: "", operator: "equals", value: name }
				]
			}))
		};
	},

	validate(config) {
		const filled = value => typeof value === "string" && value.trim();
		const ids = new Set();
		if (!Array.isArray(config?.states)) throw new Error("配置缺少状态列表");
		if (config.multiple !== undefined && typeof config.multiple !== "boolean") {
			throw new Error("请检查是否允许多个阅读状态");
		}
		for (const s of config.states) {
			if (!filled(s?.id) || ids.has(s.id) || !filled(s.name)
				|| (s.soloFilter !== undefined && typeof s.soloFilter !== "boolean")
				|| typeof s.color !== "string" || !/^#[0-9a-f]{6}$/i.test(s.color)
				|| typeof s.icon !== "string" || !["ring", "fill", "none"].includes(s.display)
				|| !["all", "any"].includes(s.match) || !Array.isArray(s.conditions)) {
				throw new Error("请检查状态名称、标识、颜色和显示选项");
			}
			ids.add(s.id);
			for (const c of s.conditions) {
				const presence = ["exists", "missing"].includes(c?.operator);
				if (!["tag", "collection", "field", "lastPage"].includes(c?.source)
					|| typeof c.field !== "string" || typeof c.value !== "string"
					|| (c.source === "field" && !filled(c.field))
					|| (!presence && (c.source === "lastPage" || !["equals", "contains"].includes(c.operator) || !filled(c.value)))) {
					throw new Error("请检查“" + s.name + "”的条件类型、字段和匹配值");
				}
			}
		}
		if (!ids.has(config.fallback)) throw new Error("请选择有效的默认状态");
		return config;
	},

	resolve(config, item, zotero) {
		function matches({ source, field, operator, value }) {
			let values;
			switch (source) {
				case "tag":
					values = item.getTags().map(t => t.tag);
					break;
				case "collection":
					values = item.getCollections().map(id => zotero.Collections.get(id)?.name);
					break;
				case "lastPage":
					return item.getAttachments().some(id => {
						const file = zotero.Items.get(id);
						return file?.isFileAttachment() && file.getAttachmentLastPageIndex() != null;
					}) === (operator === "exists");
				case "field":
					try {
						values = [item.getField(field.trim())];
					}
					catch {
						return false;
					}
			}
			values = values.filter(v => v != null && v !== false && String(v).trim());
			if (operator === "exists") return values.length > 0;
			if (operator === "missing") return !values.length;
			return values.some(v => operator === "equals" ? String(v) === value : String(v).includes(value));
		}
		const selected = [];
		for (const state of config.states) {
			if (!state.conditions.length) continue;
			if (state.match === "all" ? state.conditions.every(matches) : state.conditions.some(matches)) {
				selected.push(state);
				if (!config.multiple) break;
			}
		}
		if (!selected.length) selected.push(config.states.find(s => s.id === config.fallback));
		const { name, color, icon, display } = selected[0];
		const reading = { name, color, icon, display };
		if (config.multiple) {
			reading.matches = selected.map(({ name, color, icon, display, soloFilter = false }) =>
				({ name, color, icon, display, soloFilter }));
		}
		return reading;
	}
};
