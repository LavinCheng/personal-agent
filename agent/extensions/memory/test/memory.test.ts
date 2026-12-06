import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendMemory, buildMemoryMessage, clipMemory, readMemory } from "../index.ts";

async function tempFile(): Promise<string> {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-mem-test-"));
	return path.join(dir, "memory.md");
}

test("文件不存在时读出空串", async () => {
	assert.equal(await readMemory(await tempFile()), "");
});

test("读失败（路径是目录）必须抛错，不能伪装成没有记忆", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-mem-dir-"));
	await assert.rejects(() => readMemory(dir));
});

test("首次追加会建表头", async () => {
	const file = await tempFile();
	await appendMemory(file, "第一条");
	const content = await readFile(file, "utf8");
	assert.ok(content.startsWith("# 长期记忆"));
	assert.ok(content.includes("- 第一条"));
});

test("追加不会覆盖已有记忆", async () => {
	const file = await tempFile();
	await appendMemory(file, "旧的一");
	await appendMemory(file, "旧的一");
	await appendMemory(file, "新的二");
	const content = await readFile(file, "utf8");
	assert.equal(content.split("\n").filter((line) => line.startsWith("- ")).length, 3);
});

test("读不出来时拒绝追加，且不改动原文件", async () => {
	const file = await tempFile();
	await writeFile(file, "# 长期记忆\n\n- 重要事实\n");
	await chmod(file, 0o200); // 只写不可读
	try {
		await assert.rejects(() => appendMemory(file, "新条目"));
	} finally {
		await chmod(file, 0o600);
	}
	const content = await readFile(file, "utf8");
	assert.ok(content.includes("- 重要事实"));
	assert.ok(!content.includes("- 新条目"));
});

test("超长时保留尾部并标注省略", async () => {
	const head = "HEAD_START\n" + "旧".repeat(4000);
	const message = buildMemoryMessage(`${head}\n- 最新一条`)!;
	assert.ok(message.includes("- 最新一条"));
	assert.ok(message.includes("已省略较早的"));
	assert.ok(!message.includes("HEAD_START"));
});

test("截断从完整行开始", () => {
	const { text } = clipMemory("第一行很长很长\n第二行\n第三行", 10);
	assert.ok(text.startsWith("第二行") || text.startsWith("第三行"));
});

test("不切开 emoji 的代理对", () => {
	const { text } = clipMemory("a😀😀😀", 3);
	assert.ok(!/^[\uDC00-\uDFFF]/.test(text));
	assert.equal([...text].every((char) => char.codePointAt(0)! <= 0x10ffff), true);
});

test("context 注入记忆，空文件不注入", async () => {
	const file = await tempFile();
	await appendMemory(file, "事实 A");
	process.env.PA_MEMORY_FILE = file;
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
	const module = await import("../index.ts");
	module.default({
		on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => (handlers[name] = handler),
		registerCommand: () => {},
	} as never);
	const injected = (await handlers.context({ messages: [{ role: "user", content: "原消息" }] })) as {
		messages: Array<{ content: string }>;
	};
	assert.ok(injected.messages[0].content.includes("事实 A"));
	assert.equal(injected.messages[1].content, "原消息");

	await writeFile(file, "");
	const empty = await handlers.context({ messages: [] });
	assert.equal(empty, undefined);
});

test("记忆路径不可读时 /memory 提示错误而不是说没有记忆", async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "pa-mem-err-"));
	process.env.PA_MEMORY_FILE = dir;
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const module = await import("../index.ts");
	module.default({
		on: () => {},
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) =>
			(commands[name] = def.handler),
	} as never);

	let notified = "";
	const ctx = { ui: { notify: (message: string, kind?: string) => (notified = `${kind}:${message}`) } };
	await commands.memory("", ctx);
	assert.ok(notified.startsWith("error:读取失败"));
});
