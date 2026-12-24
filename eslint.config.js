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
