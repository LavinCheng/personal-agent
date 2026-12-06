import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import auditExtension, { appendAudit, excerpt, readAudit, shouldAuditTool } from "../index.ts";

test("哪些动作需要留痕", () => {
	assert.equal(shouldAuditTool("worktree_create", {}), true);
	assert.equal(shouldAuditTool("subagent", {}), true);
	assert.equal(shouldAuditTool("bash", { command: "git merge feature/x" }), true);
	assert.equal(shouldAuditTool("bash", { command: "rm -rf build" }), true);
	assert.equal(shouldAuditTool("bash", { command: "ls -la" }), false);
	assert.equal(shouldAuditTool("read", { path: "a" }), false);
});

test("摘要控制长度", () => {
	assert.equal(excerpt("a\n b", 10), "a b");
	assert.ok(excerpt("x".repeat(500)).endsWith("…"));
});

test("追加与读取", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-audit-"));
	const file = path.join(dir, "audit.log");
	await appendAudit(file, { event: "session_start", reason: "reload" });
	await appendAudit(file, { event: "tool_call", tool: "bash" });
	const lines = await readAudit(file, 10);
	assert.equal(lines.length, 2);
	assert.ok(lines[0].includes("reload"));
	const raw = JSON.parse(lines[1]!);
	assert.equal(raw.tool, "bash");
	assert.ok(raw.ts);
});

test("扩展记录会话、工具调用与结果", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-audit-"));
	const file = path.join(dir, "audit.log");
	process.env.PA_AUDIT_FILE = file;
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => (handlers[name] = handler),
		registerCommand: (name: string, def: { handler: never }) => (commands[name] = def.handler),
	};
	auditExtension(pi as never);

	await handlers.session_start({ reason: "reload" }, {});
	await handlers.tool_call({ toolName: "bash", input: { command: "git push origin dev" } }, {});
	await handlers.tool_result({ toolName: "bash", input: { command: "git push origin dev" }, content: [{ type: "text", text: "done" }], isError: false }, {});
	await new Promise((resolve) => setTimeout(resolve, 100));

	const lines = await readAudit(file, 10);
	assert.equal(lines.length, 3);
	assert.ok(lines.some((line) => line.includes("session_start")));
	assert.ok(lines.some((line) => line.includes("git push origin dev")));
	assert.ok(lines.some((line) => line.includes("\"isError\":false")));

	let note = "";
	await commands.audit("5", { ui: { notify: (message: string) => (note = message) } });
	assert.ok(note.includes("session_start"));
});
