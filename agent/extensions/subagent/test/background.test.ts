import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import subagentExtension, { buildArgs } from "../index.ts";

const workDir = await mkdtemp(path.join(tmpdir(), "pa-sub-test-"));
const STUB = path.join(workDir, "stub.js");
await writeFile(
	STUB,
	'const delay = Number(process.env.STUB_DELAY || 100);\nsetTimeout(() => { console.log("done: stub cwd=" + process.cwd()); process.exit(0); }, delay);\n',
);
process.env.PA_SUBAGENT_BIN = STUB;

type Result = { content: [{ text: string }]; details: { id?: string }; isError?: boolean };

function makeHarness() {
	const tools: Record<string, { execute: (...args: never[]) => Promise<Result> }> = {};
	const sent: string[] = [];
	const widgets: Array<string[] | undefined> = [];
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const pi = {
		on: () => {},
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) =>
			(commands[name] = def.handler),
		registerTool: (def: { name: string }) => {
			tools[def.name] = def as never;
		},
		sendMessage: async (message: { content: string }) => {
			sent.push(message.content);
		},
	};
	const ctx = {
		hasUI: true,
		ui: {
			setWidget: (_key: string, lines?: string[]) => widgets.push(lines),
			notify: () => {},
		},
	};
	subagentExtension(pi as never);
	return { tools, commands, ctx: ctx as never, sent, widgets };
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
	const started = Date.now();
	while (!(await check())) {
		if (Date.now() - started > timeoutMs) throw new Error("等待超时");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

async function statusOf(tools: ReturnType<typeof makeHarness>["tools"], ctx: never, id: string): Promise<string> {
	const result = await tools.subagent_status.execute("s" as never, { id } as never, undefined, undefined, ctx);
	return result.content[0].text;
}

test("后台启动立即返回 id，完成后可取结果并汇报", async () => {
	process.env.STUB_DELAY = "300";
	const { tools, ctx, sent, widgets } = makeHarness();
	const started = await tools.subagent.execute("1", { task: "后台任务", role: "reviewer" } as never, undefined, undefined, ctx);
	assert.match(started.content[0].text, /后台运行/);
	const id = started.details.id!;

	await waitFor(async () => (await statusOf(tools, ctx, id)).includes("done"));
	const result = await tools.subagent_result.execute("2", { id } as never, undefined, undefined, ctx);
	assert.match(result.content[0].text, /done: stub/);

	await waitFor(() => sent.length > 0);
	assert.ok(sent[0].includes("主动向用户简要汇报"));
	assert.ok(widgets.some((lines) => Array.isArray(lines) && lines.length > 0));
});

test("取消运行中的子 agent", async () => {
	process.env.STUB_DELAY = "5000";
	const { tools, ctx } = makeHarness();
	const started = await tools.subagent.execute("1", { task: "长任务" } as never, undefined, undefined, ctx);
	const id = started.details.id!;
	await tools.subagent_cancel.execute("2", { id } as never, undefined, undefined, ctx);
	await waitFor(async () => (await statusOf(tools, ctx, id)).includes("cancelled"));
});

test("wait=true 时同步返回结果", async () => {
	process.env.STUB_DELAY = "100";
	const { tools, ctx } = makeHarness();
	const result = await tools.subagent.execute("1", { task: "同步任务", wait: true } as never, undefined, undefined, ctx);
	assert.match(result.content[0].text, /done: stub/);
});

test("多个完成后合并成一次汇报", async () => {
	process.env.STUB_DELAY = "150";
	const { tools, ctx, sent } = makeHarness();
	const first = await tools.subagent.execute("1", { task: "任务甲" } as never, undefined, undefined, ctx);
	const second = await tools.subagent.execute("2", { task: "任务乙" } as never, undefined, undefined, ctx);
	await waitFor(() => sent.length > 0);
	assert.equal(sent.length, 1);
	assert.ok(sent[0].includes(first.details.id!));
	assert.ok(sent[0].includes(second.details.id!));
});

test("超过并发上限时拒绝", async () => {
	process.env.STUB_DELAY = "5000";
	const { tools, ctx } = makeHarness();
	for (let i = 0; i < 4; i++) {
		await tools.subagent.execute(String(i), { task: `任务 ${i}` } as never, undefined, undefined, ctx);
	}
	await assert.rejects(() => tools.subagent.execute("9", { task: "第五个" } as never, undefined, undefined, ctx));
});

test("子 agent 默认落盘，显式 false 才临时", () => {
	const persisted = buildArgs("/cli.js", "hi", "/agent", {
		name: "subagent reviewer#ab12",
		sessionId: "child-1",
		appendSystemPrompt: "父会话 ID: p1",
	});
	assert.ok(persisted.includes("--name"));
	assert.ok(persisted.includes("subagent reviewer#ab12"));
	assert.ok(persisted.includes("--session-id"));
	assert.ok(persisted.includes("child-1"));
	assert.ok(persisted.includes("--append-system-prompt"));
	assert.ok(!persisted.includes("--no-session"));

	const ephemeral = buildArgs("/cli.js", "hi", "/agent", { persistSession: false });
	assert.ok(ephemeral.includes("--no-session"));
});

test("父子链接写入与覆盖", async () => {
	const { rename, readFile } = await import("node:fs/promises");
	const dir = await mkdtemp(path.join(tmpdir(), "pa-links-"));
	const file = path.join(dir, "session-links.json");
	const { recordSessionLink } = await import("../index.ts");
	await recordSessionLink(file, { childId: "c1", parentId: "p1", role: "reviewer", task: "评审", createdAt: "t" });
	await recordSessionLink(file, { childId: "c1", parentId: "p2", role: "reviewer", task: "重审", createdAt: "t2" });
	const data = JSON.parse(await readFile(file, "utf8"));
	assert.equal(data.links.length, 1);
	assert.equal(data.links[0].parentId, "p2");
	assert.ok(rename);
});

test("cwd 参数让子 agent 在指定目录工作", async () => {
	process.env.STUB_DELAY = "100";
	const { tools, ctx } = makeHarness();
	const target = await mkdtemp(path.join(tmpdir(), "pa-sub-cwd-"));
	const started = await tools.subagent.execute("1", { task: "看目录", cwd: target } as never, undefined, undefined, ctx);
	const id = started.details.id!;
	await waitFor(async () => (await statusOf(tools, ctx, id)).includes("done"));
	const result = await tools.subagent_result.execute("2", { id } as never, undefined, undefined, ctx);
	assert.ok(result.content[0].text.includes(target));
  });


test("结果文件轮转只保留最近 N 个", async () => {
	const { writeFile: wf, readdir: rd } = await import("node:fs/promises");
	const dir = await mkdtemp(path.join(tmpdir(), "pa-prune-"));
	for (let i = 0; i < 8; i++) {
		await wf(path.join(dir, `job-${i}.md`), "x");
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	const { pruneOutputs } = await import("../index.ts");
	const removed = await pruneOutputs(dir, 3);
	assert.equal(removed, 5);
	const left = await rd(dir);
	assert.equal(left.length, 3);
});

test("子 agent 默认只拿到受限工具集", () => {
	delete process.env.PA_SUBAGENT_TOOLS;
	const args = buildArgs("/cli.js", "hi", "/agent");
	const index = args.indexOf("--tools");
	assert.ok(index >= 0);
	assert.equal(args[index + 1], "read,bash,edit,write,grep,find,ls,code_search");
	assert.ok(!args[index + 1].includes("subagent"));
	process.env.PA_SUBAGENT_TOOLS = "read,bash";
	assert.equal(buildArgs("/cli.js", "hi", "/agent")[index + 1], "read,bash");
	delete process.env.PA_SUBAGENT_TOOLS;
});

test("/delegate 立即派发并回到可交互", async () => {
	process.env.STUB_DELAY = "500";
	process.env.PA_SUBAGENT_DIR = await mkdtemp(path.join(tmpdir(), "pa-delegate-"));
	const { commands, ctx } = makeHarness();
	let note = "";
	const commandCtx = {
		cwd: "/tmp",
		sessionManager: { getSessionId: () => "parent-1" },
		hasUI: true,
		ui: { notify: (message: string) => (note = message) },
	};
	await commands.delegate("重构登录模块", commandCtx);
	assert.match(note, /executor#[a-z0-9]+/);
	assert.match(note, /完成后会汇报/);
	void ctx;
});
