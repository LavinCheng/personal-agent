import assert from "node:assert/strict";
import { test } from "node:test";
import planAct from "../index.ts";

test("Tab 在 plan/act 之间切换并同步工具集", async () => {
	const shortcuts: Record<string, () => Promise<void>> = {};
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
	let tools = ["read", "bash", "edit", "write", "grep", "find", "ls"];
	let status: string | undefined;
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => (handlers[name] = handler),
		registerCommand: () => {},
		registerShortcut: (key: string, options: { handler: (ctx: unknown) => Promise<void> }) => {
			shortcuts[key] = () => options.handler(ctx);
		},
		getActiveTools: () => [...tools],
		setActiveTools: (next: string[]) => (tools = [...next]),
		appendEntry: () => {},
	};
	const ctx = {
		hasUI: true,
		ui: { theme: { fg: (_c: string, t: string) => t }, setStatus: (_k: string, v?: string) => (status = v), notify: () => {}, confirm: async () => true },
		sessionManager: { getEntries: () => [] },
	};
	planAct(pi as never);
	await handlers.session_start({}, ctx);
	assert.equal(status, "ACT");

	await shortcuts.tab();
	assert.deepEqual(tools, ["read", "bash", "grep", "find", "ls"]);
	assert.equal(status, "PLAN");

	await shortcuts.tab();
	assert.deepEqual(tools, ["read", "bash", "edit", "write", "grep", "find", "ls"]);
	assert.equal(status, "ACT");
});
