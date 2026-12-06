import assert from "node:assert/strict";
import { test } from "node:test";
import planAct, { shouldDelegateTab } from "../index.ts";

test("斜杠命令上下文把 Tab 交还给编辑器", () => {
	assert.equal(shouldDelegateTab("/", false), true);
	assert.equal(shouldDelegateTab("/cost", false), true);
	assert.equal(shouldDelegateTab("/review 并发", false), true);
});

test("自动补全打开时交还 Tab", () => {
	assert.equal(shouldDelegateTab("hello", true), true);
});

test("路径补全上下文交还 Tab", () => {
	assert.equal(shouldDelegateTab("看看 @agent/AGENT", false), true);
	assert.equal(shouldDelegateTab("看看 @agent/AGENTS.md", false), true);
});

test("普通输入下 Tab 用于切模式", () => {
	assert.equal(shouldDelegateTab("", false), false);
	assert.equal(shouldDelegateTab("帮我修 bug", false), false);
	assert.equal(shouldDelegateTab("a / b", false), false);
});

test("session_start 安装自定义编辑器，shutdown 还原", async () => {
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
	const editors: unknown[] = [];
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => (handlers[name] = handler),
		registerCommand: () => {},
		getActiveTools: () => ["read"],
		setActiveTools: () => {},
		appendEntry: () => {},
	};
	const ctx = {
		hasUI: true,
		ui: {
			theme: { fg: (_c: string, t: string) => t, bold: (t: string) => t },
			setStatus: () => {},
			notify: () => {},
			confirm: async () => true,
			setEditorComponent: (factory: unknown) => editors.push(factory),
		},
		sessionManager: { getEntries: () => [] },
	};
	planAct(pi as never);
	await handlers.session_start({}, ctx);
	assert.equal(typeof editors.at(-1), "function");
	await handlers.session_shutdown({}, ctx);
	assert.equal(editors.at(-1), undefined);
});

test("命令切换模式并写入会话条目", async () => {
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const entries: unknown[] = [];
	let tools = ["read", "bash", "edit", "write", "grep", "find", "ls"];
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => (handlers[name] = handler),
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) =>
			(commands[name] = def.handler),
		getActiveTools: () => [...tools],
		setActiveTools: (next: string[]) => (tools = [...next]),
		appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
	};
	const ctx = {
		hasUI: true,
		ui: {
			theme: { fg: (_c: string, t: string) => t, bold: (t: string) => t },
			setStatus: () => {},
			notify: () => {},
			confirm: async () => true,
			setEditorComponent: () => {},
		},
		sessionManager: { getEntries: () => [] },
	};
	planAct(pi as never);
	await handlers.session_start({}, ctx);
	await commands.plan("", ctx);
	assert.deepEqual(tools, ["read", "bash", "grep", "find", "ls"]);
	assert.deepEqual(entries.at(-1), { type: "plan-act", data: { mode: "plan" } });
	await commands.act("", ctx);
	assert.equal(tools.length, 7);
});
