(() => {
	"use strict";

	// Adapted from Agentero's applyStarterPrompt (see THIRD_PARTY_NOTICES.md).
	// Zotero keeps the user's text first and stores paper references separately.
	function applyStarterPrompt(draft, prompt, previous) {
		let rest = draft;
		if (previous && (rest === previous || rest.startsWith(previous + "\n"))) {
			rest = rest.slice(previous.length).replace(/^\n/, "");
		}
		else if (previous && rest.endsWith("\n" + previous)) {
			rest = rest.slice(0, -previous.length - 1);
		}
		return rest ? rest + "\n" + prompt : prompt;
	}

	let active;
	let serial = 0;

	function close(restoreFocus = false) {
		if (!active) return;
		const { menu, trigger } = active;
		active = null;
		trigger.setAttribute("aria-expanded", "false");
		if (restoreFocus) trigger.focus({ preventScroll: true });
		if (menu.isConnected) menu.hidePopover?.();
		menu.hidden = true;
	}

	document.addEventListener("pointerdown", event => {
		if (active && !active.root.contains(event.target)) close();
	});
	document.addEventListener("scroll", event => {
		if (!active || !event.target.contains(active.root)) return;
		// Focusing an off-screen trigger can queue a scroll event before opening.
		const box = active.trigger.getBoundingClientRect();
		if (box.top !== active.box.top || box.left !== active.box.left) close(true);
	}, true);
	window.addEventListener("resize", () => close(true));
	window.addEventListener("blur", () => close());

	function position(menu, trigger) {
		const margin = 8;
		const gap = 6;
		menu.style.left = menu.style.top = margin + "px";
		const box = trigger.getBoundingClientRect();
		const { width, height } = menu.getBoundingClientRect();
		const below = box.bottom + gap;
		const above = box.top - gap - height;
		const top = box.top < innerHeight - box.bottom ? below : above;
		menu.style.left = Math.max(margin, Math.min(box.right - width, innerWidth - width - margin)) + "px";
		menu.style.top = Math.max(margin, Math.min(top, innerHeight - height - margin)) + "px";
		return box;
	}

	function more(buttons, label = "更多操作") {
		const root = document.createElement("div");
		root.className = "action-more";
		const trigger = document.createElement("button");
		trigger.type = "button";
		trigger.className = "more";
		trigger.title = label;
		trigger.setAttribute("aria-label", trigger.title);
		trigger.setAttribute("aria-haspopup", "menu");
		trigger.setAttribute("aria-expanded", "false");
		trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.1M12 12h.1M19 12h.1" stroke-width="3.4"/></svg>';

		const menu = document.createElement("div");
		menu.className = "action-menu";
		menu.id = "action-menu-" + ++serial;
		menu.tabIndex = -1;
		menu.hidden = true;
		menu.setAttribute("popover", "manual");
		menu.setAttribute("role", "menu");
		menu.setAttribute("aria-label", trigger.title);
		trigger.setAttribute("aria-controls", menu.id);
		for (const button of buttons) {
			button.type = "button";
			button.tabIndex = -1;
			button.setAttribute("role", "menuitem");
			button.append(button.dataset.label || button.title);
			menu.append(button);
		}
		root.append(trigger, menu);

		function move(key) {
			const items = buttons.filter(item => !item.disabled && !item.hidden);
			if (!items.length) return menu.focus();
			const index = items.indexOf(document.activeElement);
			if (key === "Home" || (key === "ArrowDown" && index < 0)) items[0].focus();
			else if (key === "End" || (key === "ArrowUp" && index < 0)) items.at(-1).focus();
			else items[(index + items.length + (key === "ArrowDown" ? 1 : -1)) % items.length].focus();
		}
		function open(key) {
			close();
			trigger.setAttribute("aria-expanded", "true");
			menu.hidden = false;
			menu.showPopover?.();
			active = { root, trigger, menu, box: position(menu, trigger) };
			move(key);
		}

		// Preserve the native selection for actions that operate on an excerpt.
		root.onmousedown = event => event.preventDefault();
		root.addEventListener("focusout", event => {
			if (active?.root === root && !root.contains(event.relatedTarget)) close();
		});
		trigger.onclick = () => menu.hidden ? open("Home") : close(true);
		menu.onclick = event => {
			if (event.target.closest("button:enabled")) close(true);
		};
		root.onkeydown = event => {
			if (event.isComposing) return;
			const { key } = event;
			if (key === "ArrowDown" || key === "ArrowUp" || (!menu.hidden && (key === "Home" || key === "End"))) {
				event.preventDefault();
				if (menu.hidden) open(key);
				else move(key);
			}
			else if (!menu.hidden && (key === "Escape" || key === "Tab")) {
				event.stopPropagation();
				if (key === "Escape") event.preventDefault();
				close(true);
			}
		};
		return root;
	}

	window.ChatControls = { applyStarterPrompt, more };
})();
