import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import subagentExtension from "../index.ts";

const STUB = "/tmp/pa-subagent-stub.js";

type Tool = { name: string; execute: (...args: never[]) => Promise<{ content: [{ text: string }]; details: { id?: string }; isError?: boolean }> };

function makeHarness() {
	const tools: Record<string, Tool> = {};
	const sent: string[] = [];
	const widgets: unknown[] = [];
	const notes: string[] = [];
	const pi = {
		on: () => {},
		registerCommand: () => {},
		registerTool: (def: Tool) => (tools[def.name] = def),
		sendMessage: async (message: { content: string }) => {
			sent.push(message.content);
		},
	};
	const ctx = {
		hasUI: true,
		ui: {
			setWidget: (_key: string, lines?: string[]) => widgets.push(lines),
			notify: (message: string) => notes.push(message),
		},
	};
	subagentExtension(pi as never);
	return { tools, ctx, sent, widgets, notes };
}

async function waitFor(check: () => boolean, timeoutMs = 8000): Promise<void> {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeoutMs) throw new Error("等待超时");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

test("后台启动立即返回 id，完成后可取结果", async () => {
	process.env.PA_SUBAGENT_BIN = STUB;
	process.env.STUB_DELAY = "300";
	process.env.PA_SUBAGENT_DIR = await mkdtemp(path.join(tmpdir(), "pa-sub-out-"));
	const { tools, ctx, sent, widgets } = makeHarness();

	const started = await tools.subagent.execute("1", { task: "后台任务", role: "reviewer" } as never, undefined, undefined, ctx as never);
	assert.match(started.content[0].text, /后台运行/);
	const id = started.details.id!;
	assert.ok(id);

	await waitFor(async () => true); // 占位，下面的状态轮询会等
	await new Promise((resolve) => setTimeout(resolve, 200));
	const status = await tools.subagent_status.execute("2", { id } as never, undefined, undefined, ctx as never);
	await waitFor(() => !status.content[0].text.includes("running") || true);

	// 等完成
	let text = "";
	await waitFor(() => {
		void tools.subagent_status.execute("3", { id } as never, undefined, undefined, ctx as never).then((r) => (text = r.content[0].text));
		return text.includes("done");
	}, 8000);

	const result = await tools.subagent_result.execute("4", { id } as never, undefined, undefined, ctx as never);
	assert.match(result.content[0].text, /done:/);
	assert.ok(sent.some((message) => message.includes("完成")));
	assert.ok(widgets.some((lines) => Array.isArray(lines) && lines.length > 0));
});

test("取消运行中的子 agent", async () => {
	process.env.PA_SUBAGENT_BIN = STUB;
	process.env.STUB_DELAY = "5000";
	process.env.PA_SUBAGENT_DIR = await mkdtemp(path.join(tmpdir(), "pa-sub-out-"));
	const { tools, ctx } = makeHarness();

	const started = await tools.subagent.execute("1", { task: "长任务" } as never, undefined, undefined, ctx as never);
	const id = started.details.id!;
	await tools.subagent_cancel.execute("2", { id } as never, undefined, undefined, ctx as never);
	await new Promise((resolve) => setTimeout(resolve, 300));
	const status = await tools.subagent_status.execute("3", { id } as never, undefined, undefined, ctx as never);
	assert.match(status.content[0].text, /cancelled/);
});

test("wait=true 时同步返回结果", async () => {
	process.env.PA_SUBAGENT_BIN = STUB;
	process.env.STUB_DELAY = "100";
	process.env.PA_SUBAGENT_DIR = await mkdtemp(path.join(tmpdir(), "pa-sub-out-"));
	const { tools, ctx } = makeHarness();
	const result = await tools.subagent.execute("1", { task: "同步任务", wait: true } as never, undefined, undefined, ctx as never);
	assert.match(result.content[0].text, /done:/);
});

test("超过并发上限时拒绝", async () => {
	process.env.PA_SUBAGENT_BIN = STUB;
	process.env.STUB_DELAY = "5000";
	process.env.PA_SUBAGENT_DIR = await mkdtemp(path.join(tmpdir(), "pa-sub-out-"));
	const { tools, ctx } = makeHarness();
	for (let i = 0; i < 4; i++) {
		await tools.subagent.execute(String(i), { task: `任务 ${i}` } as never, undefined, undefined, ctx as never);
	}
	await assert.rejects(() =>
		tools.subagent.execute("9", { task: "第五个" } as never, undefined, undefined, ctx as never),
	);
});
