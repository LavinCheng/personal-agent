import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildRows, loadLinks, loadSessions, readSessionMeta } from "../index.ts";

async function makeSession(root: string, dir: string, id: string, name: string | undefined, prompt: string) {
	const folder = path.join(root, "sessions", dir);
	await mkdir(folder, { recursive: true });
	const file = path.join(folder, `${dir}_${id}.jsonl`);
	const lines = [JSON.stringify({ type: "session", id, cwd: "/tmp/x" })];
	if (name) lines.push(JSON.stringify({ type: "session_info", name }));
	lines.push(JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: prompt }] } }));
	await writeFile(file, lines.join("\n"));
	return file;
}

test("读取会话元数据", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "pa-st-"));
	const file = await makeSession(root, "d1", "id1", "我的会话", "第一句话");
	const meta = await readSessionMeta(file);
	assert.equal(meta?.id, "id1");
	assert.equal(meta?.name, "我的会话");
	assert.equal(meta?.firstPrompt, "第一句话");
});

test("加载全部会话与链接", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "pa-st-"));
	await makeSession(root, "d1", "p1", "父", "父任务");
	await makeSession(root, "d1", "c1", undefined, "子任务");
	process.env.PA_SESSION_LINKS = path.join(root, "links.json");
	await writeFile(process.env.PA_SESSION_LINKS, JSON.stringify({ links: [{ childId: "c1", parentId: "p1" }] }));
	const sessions = await loadSessions(root);
	assert.equal(sessions.length, 2);
	const links = await loadLinks(root);
	assert.equal(links.length, 1);
});

test("当前是父/子时树形排布", async () => {
	const sessions = [
		{ id: "p1", file: "/s/p1", name: "父会话" },
		{ id: "c1", file: "/s/c1", name: "子会话" },
		{ id: "x1", file: "/s/x1", name: "其他" },
	];
	const links = [{ childId: "c1", parentId: "p1" }];

	const asParent = buildRows("p1", sessions, links);
	assert.equal(asParent[0].marker, "current");
	assert.equal(asParent[1].marker, "child");
	assert.ok(asParent[1].label.includes("↳"));

	const asChild = buildRows("c1", sessions, links);
	assert.equal(asChild[0].marker, "parent");
	assert.equal(asChild[1].marker, "current");
});
