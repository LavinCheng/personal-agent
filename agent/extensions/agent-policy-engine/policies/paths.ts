/**
 * 文件写入策略：保护密钥、版本库、依赖和项目外路径。
 *
 * 只作用于 write / edit 两个工具；read 不限制。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 这些目录内部的任何写入都拒绝。 */
const PROTECTED_SEGMENTS = new Set([".git", "node_modules", ".ssh", "sessions"]);

/** 这些文件名一律拒绝。 */
const PROTECTED_BASENAMES = new Set(["auth.json", "trust.json", "models-store.json"]);

/** worktree 根目录：主会话在 dev，分支改动在这些目录里进行。 */
export function worktreeRoot(env: NodeJS.ProcessEnv = process.env): string {
	return env.PA_WORKTREE_ROOT ?? path.join(os.homedir(), "work", "pa-worktrees");
}

/** 临时目录的几种写法（macOS 上 /tmp 是 /private/tmp 的软链）。 */
function tempRoots(): string[] {
	const roots = new Set([os.tmpdir(), "/tmp", "/private/tmp"]);
	try {
		roots.add(fs.realpathSync(os.tmpdir()));
	} catch {
		// 取不到真实路径时忽略
	}
	return [...roots];
}

/** 检查写文件路径，返回拦截理由；放行返回 undefined。 */
export function checkPath(target: string, cwd: string): string | undefined {
	if (!target) return undefined;

	const absolute = path.resolve(cwd, target);
	const relative = path.relative(cwd, absolute);
	if (relative.startsWith("..") || path.isAbsolute(relative)) {
		const roots = [...tempRoots(), worktreeRoot()];
		const allowed = roots.some((root) => absolute === root || absolute.startsWith(path.resolve(root) + path.sep));
		if (!allowed) return "写入范围限当前项目、worktree 根目录或临时目录";
	}

	for (const segment of absolute.split(path.sep)) {
		if (PROTECTED_SEGMENTS.has(segment)) return `禁止修改 ${segment}/`;
	}

	const base = path.basename(absolute);
	if (base === ".env" || base.startsWith(".env.")) return "禁止修改 .env";
	if (PROTECTED_BASENAMES.has(base)) return `禁止修改 ${base}`;
	return undefined;
}
