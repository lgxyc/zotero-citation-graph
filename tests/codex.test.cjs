const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function fixture({ isolated = true, account = "chatgpt", fail = false, mac = false, tools = [] } = {}) {
	const requests = [];
	let stopped = 0;
	const Subprocess = {
		getEnvironment: () => ({ HOME: "/fixture", PATH: "/usr/bin" }),
		async pathSearch(name, { PATH }) {
			assert.ok(PATH.includes("/fixture/.local/bin"));
			return "/fixture/.local/bin/" + name;
		},
		async call({ command, environment, arguments: args, workdir }) {
			assert.equal(workdir, "/fixture");
			if (mac) assert.equal(command, "/fixture/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex");
			assert.ok(environment.PATH.includes("/fixture/.local/bin"));
			assert.equal(args[0], "app-server");
			const chunks = [];
			function write(line) {
				const { method, id, params, result: reply } = JSON.parse(line);
				requests.push({ method, params, id, reply });
				if (reply) return;
				if (!id) return;
				let result = {};
				const events = [];
				if (method === "account/read") result.account = { type: account };
				if (method === "model/list") {
					const model = params.cursor ? "second" : "first";
					result.data = [{ model, inputModalities: params.cursor ? ["text", "image"] : ["text"], supportedReasoningEfforts: [{ reasoningEffort: "low" }],
						defaultReasoningEffort: "low", isDefault: model === "second" }];
					result.nextCursor = params.cursor ? null : "more";
				}
				if (method === "thread/start") {
					result = { thread: { id: "paper" }, isolatedDynamicTools: isolated,
						sandbox: { type: "readOnly", networkAccess: false }, modelProvider: "openai" };
				}
				if (method === "turn/start") {
					result.turn = { id: "turn" };
					for (const [i, call] of tools.entries()) events.push({
						id: "call-" + i, method: "item/tool/call",
						params: { threadId: "paper", turnId: "turn", tool: "paper", namespace: null, callId: String(i), ...call }
					});
					events.push({ method: "item/started", params: { threadId: "paper", item: { type: "userMessage", content: params.input } } });
					for (const delta of ["蓝", "色"]) events.push({ method: "item/agentMessage/delta",
						params: { threadId: "paper", turnId: "turn", delta } });
					events.push({ method: "turn/completed", params: { threadId: "paper",
						turn: { id: "turn", status: fail ? "failed" : "completed", error: { message: "offline" } } } });
				}
				const body = [{ method: "account/updated" }, { id, result }, ...events]
					.map(message => JSON.stringify(message) + "\n").join("");
				chunks.push(body.slice(0, 7));
				for (let i = 7; i < body.length; i += 32768) chunks.push(body.slice(i, i + 32768));
			}
			return {
				stdin: { write }, stdout: { readString: async () => chunks.shift() },
				kill: async () => { stopped++; }
			};
		}
	};
	const Zotero = {
		isMac: mac,
		File: { pathToFile: path => ({
			path, isSymlink: () => true,
			normalize() { this.path = "/fixture/@openai/codex/bin/codex.js"; }
		}) }
	};
	const Client = vm.runInNewContext(readFileSync("src/codex.js", "utf8") + "\nCodexClient",
		{ Zotero, IOUtils: { exists: async () => true }, ChromeUtils: { importESModule: () => ({ Subprocess }) }, setTimeout, clearTimeout });
	return { client: new Client(), requests, stopped: () => stopped };
}

test("Codex enumerates choices and streams a single tool-free ephemeral turn", async () => {
	const { client, requests, stopped } = fixture();
	const models = await client.models();
	assert.equal(models[0].id, "second");
	assert.equal(models[0].efforts[0], "low");
	assert.equal(models[1].id, "first");
	assert.equal(models[0].supportsImages, true);
	assert.equal(models[1].supportsImages, false);
	const chunks = [];
	const answer = await client.ask({ prompt: "What color?", model: "second", effort: "low" }, s => chunks.push(s));
	assert.equal(answer, "蓝色");
	assert.deepEqual(chunks, ["蓝", "色"]);
	const thread = requests.find(r => r.method === "thread/start").params;
	assert.equal(thread.model, "second");
	assert.equal(thread.isolatedDynamicTools, true);
	assert.equal(thread.ephemeral, true);
	assert.deepEqual(thread.environments, []);
	assert.deepEqual(thread.dynamicTools, []);
	assert.equal(thread.sandbox, "read-only");
	assert.equal(requests.at(-1).params.effort, "low");
	assert.deepEqual(requests.at(-1).params.input, [{ type: "text", text: "What color?" }]);
	assert.equal(stopped(), 2);
});

test("Codex sends ordered image inputs only with the question", async () => {
	const { client, requests } = fixture();
	const images = [
		{ url: "data:image/png;base64," + "AAAA".repeat(65536), page: 8 },
		{ url: "data:image/jpeg;base64,/9j/2Q==" }
	];
	await client.ask({ prompt: "Compare", images });
	assert.doesNotMatch(JSON.stringify(requests.slice(0, -1)), /data:image/);
	assert.deepEqual(requests.at(-1).params.input, [
		{ type: "text", text: "Compare" },
		{ type: "image", url: images[0].url },
		{ type: "image", url: images[1].url }
	]);
});

test("Codex never sends text or images if isolation or ChatGPT login is missing", async () => {
	for (const options of [{ isolated: false }, { account: "apiKey" }]) {
		const { client, requests, stopped } = fixture(options);
		await assert.rejects(client.ask({ prompt: "Private excerpt", images: [{ url: "data:image/png;base64,AAAA" }] }), /isolated|ChatGPT/);
		assert.doesNotMatch(JSON.stringify(requests), /Private excerpt|data:image/);
		assert.equal(stopped(), 1);
	}
});

test("cancel discards buffered deltas and permits a fresh turn", async () => {
	const { client, stopped } = fixture();
	const chunks = [];
	await assert.rejects(client.ask({ prompt: "A" }, delta => {
		chunks.push(delta);
		client.cancel();
	}), { name: "AbortError" });
	assert.deepEqual(chunks, ["蓝"]);
	assert.equal(await client.ask({ prompt: "B" }), "蓝色");
	assert.equal(stopped(), 2);
});

test("a failed turn does not return a partial answer as complete", async () => {
	const { client, stopped } = fixture({ fail: true });
	await assert.rejects(client.ask({ prompt: "A" }), /offline/);
	assert.equal(stopped(), 1);
});

test("macOS starts the native Codex binary bundled with the npm launcher", async () => {
	const { client } = fixture({ mac: true });
	assert.equal((await client.models()).length, 2);
});

test("isolated turns answer repeatable paper calls by their request IDs, including failures and page images", async () => {
	const { client, requests } = fixture({ tools: ["missing", "search", "image"].map(action => ({ arguments: { action } })) });
	const image = { type: "inputImage", imageUrl: "data:image/png;base64,AAAA" };
	const tool = {
		spec: { type: "function", name: "paper", description: "Read", inputSchema: { type: "object" } },
		async call({ action }) {
			if (action === "missing") throw Error("Out of range");
			return action === "search" ? "Page 25" : [image];
		}
	};
	assert.equal(await client.ask({ prompt: "Compare", tool }), "蓝色");
	assert.deepEqual(requests.find(r => r.method === "thread/start").params.dynamicTools, [tool.spec]);
	assert.deepEqual(requests.filter(r => r.reply).map(r => [r.id, r.reply.success, r.reply.contentItems]), [
		["call-0", false, [{ type: "inputText", text: "Out of range" }]],
		["call-1", true, [{ type: "inputText", text: "Page 25" }]],
		["call-2", true, [image]]
	]);
});

test("other tools, namespaces, threads and turns cannot access papers", async () => {
	for (const call of [{ tool: "shell" }, { namespace: "external" }, { threadId: "other" }, { turnId: "other" }]) {
		const { client, requests } = fixture({ tools: [call] });
		const tool = { spec: { name: "paper" }, call: () => assert.fail("unexpected disclosure") };
		await assert.rejects(client.ask({ prompt: "Compare", tool }), /Unexpected Codex/);
		assert.ok(!requests.some(r => r.reply));
	}
});

test("cancellation during paper retrieval suppresses the tool response", async () => {
	const { client, requests } = fixture({ tools: [{}] });
	const tool = { spec: { name: "paper" }, call() { client.cancel(); return "Private text"; } };
	await assert.rejects(client.ask({ prompt: "Compare", tool }), { name: "AbortError" });
	assert.ok(!requests.some(r => r.reply));
});
