/**
 * worktree 工具：为分支任务创建独立工作目录。
 *
 * 主会话留在 dev，改动在 worktree 里由 subagent（传 cwd）完成，互不干扰。
 * 目录固定在 <root> 下，root 默认 ~/work/pa-worktrees，可用 PA_WORKTREE_ROOT 覆盖。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { access, mkdir, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";

export function worktreeRoot(env: NodeJS.ProcessEnv = process.env): string {
	return env.PA_WORKTREE_ROOT ?? path.join(os.homedir(), "work", "pa-worktrees");
}

/** 只允许操作 root 下的目录，避免误删别处。 */
export function isInsideRoot(target: string, root: string): boolean {
	const relative = path.relative(root, path.resolve(target));
	return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function pathForBranch(branch: string, root = worktreeRoot()): string {
	return path.join(root, branch.replace(/^feature\//, ""));
}

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

async function git(pi: ExtensionAPI, cwd: string, args: string[]): Promise<{ out: string; code: number }> {
	try {
		const result = await pi.exec("git", args, { cwd });
		return { out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(), code: result.code ?? 0 };
	} catch (error) {
		return { out: error instanceof Error ? error.message : String(error), code: 1 };
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "worktree_create",
		label: "Worktree Create",
		description:
			"为分支创建独立工作目录（默认 ~/work/pa-worktrees/<名字>），并链接 node_modules。之后用 subagent 的 cwd 参数在该目录干活，主会话可留在 dev。",
		parameters: Type.Object({
			branch: Type.String({ description: "新分支名，如 feature/memory-cleanup" }),
			base: Type.Optional(Type.String({ description: "基于哪个分支，默认 dev" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx: ExtensionContext) {
			if (!BRANCH_PATTERN.test(params.branch)) {
				return { content: [{ type: "text", text: `分支名不合法：${params.branch}` }], details: {}, isError: true };
			}
			const root = worktreeRoot();
			const target = pathForBranch(params.branch, root);
			await mkdir(root, { recursive: true });
			const base = params.base ?? "dev";
			const result = await git(pi, ctx.cwd, ["worktree", "add", "-b", params.branch, target, base]);
			if (result.code !== 0) {
				return { content: [{ type: "text", text: `创建失败：${result.out}` }], details: {}, isError: true };
			}
			const modules = path.join(ctx.cwd, "node_modules");
			try {
				await access(modules);
				await symlink(modules, path.join(target, "node_modules"));
			} catch {
				// 没有 node_modules 或已存在时忽略
			}
			return {
				content: [{ type: "text", text: `已创建 ${params.branch}：${target}\n用 subagent 时传 cwd=${target}` }],
				details: { branch: params.branch, path: target },
			};
		},
	});

	pi.registerTool({
		name: "worktree_list",
		label: "Worktree List",
		description: "列出当前仓库的所有 worktree。",
		parameters: Type.Object({}),
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx: ExtensionContext) {
			const result = await git(pi, ctx.cwd, ["worktree", "list", "--porcelain"]);
			if (result.code !== 0) return { content: [{ type: "text", text: result.out }], details: {}, isError: true };
			const entries: string[] = [];
			let current: { path?: string; branch?: string } = {};
			for (const line of result.out.split("\n")) {
				if (line.startsWith("worktree ")) current = { path: line.slice(9) };
				else if (line.startsWith("branch ")) current.branch = line.slice(7).replace("refs/heads/", "");
				else if (line.trim() === "") {
					if (current.path) entries.push(`${current.branch ?? "(detached)"} → ${current.path}`);
					current = {};
				}
			}
			if (current.path) entries.push(`${current.branch ?? "(detached)"} → ${current.path}`);
			return { content: [{ type: "text", text: entries.join("\n") || "没有 worktree" }], details: {} };
		},
	});

	pi.registerTool({
		name: "worktree_remove",
		label: "Worktree Remove",
		description: "删除一个 worktree（仅限 worktree root 下）。分支不会自动删除。",
		parameters: Type.Object({
			path: Type.String({ description: "worktree 路径" }),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx: ExtensionContext) {
			const root = worktreeRoot();
			if (!isInsideRoot(params.path, root)) {
				return { content: [{ type: "text", text: `只允许删除 ${root} 下的目录` }], details: {}, isError: true };
			}
			const result = await git(pi, ctx.cwd, ["worktree", "remove", params.path]);
			if (result.code !== 0) {
				return { content: [{ type: "text", text: `删除失败：${result.out}` }], details: {}, isError: true };
			}
			return { content: [{ type: "text", text: `已删除 ${params.path}` }], details: {} };
		},
	});
}
