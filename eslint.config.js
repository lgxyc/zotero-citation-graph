import js from "@eslint/js";
import globals from "globals";

export default [
	{ ignores: ["content/lib/**", "build/**", ".agents/worktrees/**"] },
	js.configs.recommended,
	{
		files: ["bootstrap.js", "prefs.js", "src/*.js", "content/*.js", "dev/*.js"],
		languageOptions: { sourceType: "script", globals: globals.browser }
	},
	{
		files: ["tests/*.cjs", "scripts/*.mjs", "eslint.config.js"],
		languageOptions: { globals: globals.node }
	}
];
