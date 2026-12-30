import js from "@eslint/js";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";

export default [
	{ ignores: ["content/lib/**", "build/**", "**/.venv/**", ".agents/worktrees/**", ".agents/skills/**", ".agents/mcp/local/**"] },
	js.configs.recommended,
	{
		plugins: { sonarjs },
		rules: {
			"sonarjs/no-identical-functions": "error",
			"sonarjs/no-duplicated-branches": "error",
			"sonarjs/no-unused-collection": "error"
		}
	},
	{
		files: ["bootstrap.js", "prefs.js", "src/*.js", "content/*.js", "dev/*.js", "scripts/zotero/*.js"],
		languageOptions: { sourceType: "script", globals: globals.browser }
	},
	{
		files: ["bootstrap.js", "src/*.js", "content/*.js"],
		rules: {
			"no-restricted-syntax": ["error", {
				selector: "CallExpression[callee.name='alert'], CallExpression[callee.property.name='alert']",
				message: "Use Notices.show in the host or an inline status in the view."
			}]
		}
	},
	{
		files: ["scripts/zotero/real*.js"],
		rules: {
			"no-restricted-syntax": ["error",
				{
					selector: "AssignmentExpression[left.property.name=/^(value|checked|selectedIndex|scrollTop|textContent|innerHTML)$/]",
					message: "Drive the visible control through Gecko input."
				},
				{
					selector: "CallExpression[callee.property.name=/^(dispatchEvent|scrollIntoView|scrollBy|scrollTo|saveTx|setField|addRelatedItem|importFromFile|selectCollection|selectItem)$/]",
					message: "Use trusted input for live acceptance and reserve direct calls for offline fixtures."
				},
				{
					selector: "CallExpression[callee.property.name='click']",
					message: "Use the Gecko click helper on a visible control."
				}
			]
		}
	},
	{
		files: ["content/**/*.js"],
		ignores: ["content/preferences.js"],
		rules: {
			"no-restricted-globals": ["error", {
				checkGlobalObject: true,
				globals: ["Zotero", "ZoteroPane", "Zotero_Tabs", "ChromeUtils", "Services", "Components", "IOUtils"].map(name => ({
					name, message: "Access privileged APIs in src/plugin.js and send serializable data through the host bridge."
				}))
			}]
		}
	},
	{
		files: ["tests/*.cjs", "scripts/*.mjs", "eslint.config.js"],
		languageOptions: { globals: globals.node }
	}
];
