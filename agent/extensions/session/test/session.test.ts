import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import sessionExtension, { appendWorklog, clipWorklog, contextRatio, readWorklog } from "../index.ts";

test("工作日志追加与读取", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-wl-"));
	const file = path.join(dir, "worklog.md");
	assert.equal(await readWorklog(file), "");
	await appendWorklog(file, "第一个里程碑");
	const content = await readWorklog(file);
	assert.ok(content.startsWith("# 工作日志"));
	assert.ok(content.includes("第一个里程碑"));
});

test("超长工作日志保留尾部", () => {
	const text = clipWorklog(`${"旧".repeat(7000)}\n最新进度`, 100);
	assert.ok(text.includes("最新进度"));
	assert.ok(text.startsWith("…"));
});

test("上下文比例", () => {
	assert.equal(contextRatio(800, 1000), 0.8);
	assert.equal(contextRatio(undefined, 1000), 0);
	assert.equal(contextRatio(1, undefined), 0);
});

function harness(file: string) {
	process.env.PA_WORKLOG_FILE = file;
	const tools: Record<string, { execute: (...args: never[]) => Promise<{ content: [{ text: string }] }> }> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const settled: Array<() => Promise<void>> = [];
	const sent: string[] = [];
	const pi = {
		registerTool: (def: { name: string }) => (tools[def.name] = def as never),
		registerCommand: (name: string, def: { handler: never }) => (commands[name] = def.handler),
		on: (event: string, handler: () => Promise<void>) => {
			if (event === "agent_settled") settled.push(handler);
		},
		sendUserMessage: (text: string) => sent.push(text),
	};
	sessionExtension(pi as never);
	return { tools, commands, settled, sent };
}

test("session_restart 在本轮结束后触发 handoff 命令", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-wl-"));
	const { tools, settled, sent } = harness(path.join(dir, "worklog.md"));
	await tools.session_restart.execute("1", { note: "交给下一个会话" } as never, undefined, undefined, undefined, undefined);
	for (const handler of settled) await handler();
	assert.deepEqual(sent, ["/handoff"]);
});

test("handoff 用工作日志创建新会话", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-wl-"));
	const file = path.join(dir, "worklog.md");
	await appendWorklog(file, "待办：跑测试");
	const { commands } = harness(file);

	let appended = "";
	let kickoff = "";
	let parent: string | undefined;
	const ctx = {
		sessionManager: { getSessionFile: () => "/tmp/session.jsonl" },
		newSession: async (options: {
			parentSession?: string;
			setup: (sm: { appendMessage: (message: { content: string }) => void }) => Promise<void>;
			withSession: (next: { sendUserMessage: (text: string) => Promise<void> }) => Promise<void>;
		}) => {
			parent = options.parentSession;
			await options.setup({ appendMessage: (message) => (appended = message.content) });
			await options.withSession({ sendUserMessage: async (text) => (kickoff = text) });
			return { cancelled: false };
		},
	};
	await commands.handoff("", ctx);
	assert.equal(parent, "/tmp/session.jsonl");
	assert.ok(appended.includes("待办：跑测试"));
	assert.ok(kickoff.includes("worklog"));
});
