import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { execFile } from "node:child_process";
import worktreeExtension, { isInsideRoot, pathForBranch, worktreeRoot } from "../index.ts";

const root = await mkdtemp(path.join(tmpdir(), "pa-wt-root-"));
process.env.PA_WORKTREE_ROOT = root;

const repo = await mkdtemp(path.join(tmpdir(), "pa-wt-repo-"));
const run = (cwd: string, args: string[]) =>
	new Promise<string>((resolve) =>
		execFile("git", args, { cwd }, (error, stdout, stderr) => resolve(error ? String(stderr) : String(stdout))),
	);
await run(repo, ["init", "-q"]);
await run(repo, ["config", "user.email", "t@t.local"]);
await run(repo, ["config", "user.name", "t"]);
await writeFile(path.join(repo, "a.txt"), "x");
await run(repo, ["add", "."]);
await run(repo, ["commit", "-qm", "init"]);
await run(repo, ["branch", "dev"]);

function harness() {
	const tools: Record<string, { execute: (...args: never[]) => Promise<{ content: [{ text: string }]; details: { path?: string }; isError?: boolean }> }> = {};
	const pi = {
		registerTool: (def: { name: string }) => (tools[def.name] = def as never),
		exec: async (cmd: string, args: string[], options?: { cwd?: string }) => {
			const out = await run(options?.cwd ?? repo, args);
			return { stdout: out, stderr: "", code: 0 };
		},
	};
	worktreeExtension(pi as never);
	return { tools, ctx: { cwd: repo } as never };
}

test("路径与 root 判定", () => {
	assert.equal(isInsideRoot(path.join(root, "x"), root), true);
	assert.equal(isInsideRoot("/etc/hosts", root), false);
	assert.equal(pathForBranch("feature/foo", root), path.join(root, "foo"));
	assert.equal(worktreeRoot({ PA_WORKTREE_ROOT: "/tmp/wt" }), "/tmp/wt");
});

test("创建、列出、删除 worktree", async () => {
	const { tools, ctx } = harness();
	const created = await tools.worktree_create.execute("1", { branch: "feature/demo", base: "dev" } as never, undefined, undefined, ctx);
	assert.equal(created.isError, undefined);
	const target = created.details.path!;
	const listed = await tools.worktree_list.execute("2", {} as never, undefined, undefined, ctx);
	assert.ok(listed.content[0].text.includes("feature/demo"));
	const removed = await tools.worktree_remove.execute("3", { path: target } as never, undefined, undefined, ctx);
	assert.equal(removed.isError, undefined);
});

test("拒绝删除 root 之外的目录", async () => {
	const { tools, ctx } = harness();
	const result = await tools.worktree_remove.execute("1", { path: "/etc" } as never, undefined, undefined, ctx);
	assert.equal(result.isError, true);
});
