import assert from "node:assert/strict";
import { test } from "node:test";
import runtimeExtension from "../index.ts";

test("reload_now 在本轮结束后发 reload 命令", async () => {
	const tools: Record<string, { execute: () => Promise<{ terminate?: boolean }> }> = {};
	const commands: Record<string, unknown> = {};
	const settled: Array<() => Promise<void>> = [];
	const sent: string[] = [];
	const pi = {
		registerTool: (def: { name: string }) => (tools[def.name] = def as never),
		registerCommand: (name: string) => (commands[name] = true),
		on: (event: string, handler: () => Promise<void>) => {
			if (event === "agent_settled") settled.push(handler);
		},
		sendUserMessage: (text: string) => sent.push(text),
	};
	runtimeExtension(pi as never);
	assert.ok(commands["reload-now"]);
	const result = await tools.reload_now.execute();
	assert.equal(result.terminate, true);
	for (const handler of settled) await handler();
	assert.deepEqual(sent, ["/reload-now"]);
});
