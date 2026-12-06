/**
 * bash 命令策略：拦截不可回滚或影响面过大的命令。
 *
 * 只做静态文本判断，不执行命令。规则是数据，增删改都只动下面的常量。
 * 已知边界：`sh -c "..."`、`python -c`、`node -e`、base64 解码等可以绕过，
 * 这里拦的是"手滑"和"模型想当然"，不是防恶意。
 */
import os from "node:os";
import path from "node:path";

/** worktree 根目录：与主项目同级允许写/删。 */
export function worktreeRoot(env: NodeJS.ProcessEnv = process.env): string {
	return env.PA_WORKTREE_ROOT ?? path.join(os.homedir(), "work", "pa-worktrees");
}

/** 递归删除：危险目标或不在项目/worktree 内的路径一律拦。 */
export function checkRecursiveDelete(segment: string, cwd: string): string | undefined {
	const match = segment.trim().match(/^rm\s+(.+)$/);
	if (!match) return undefined;

	const args = match[1].split(/\s+/).filter(Boolean);
	const flags = args.filter((a) => a.startsWith("-"));
	const targets = args.filter((a) => !a.startsWith("-"));
	const recursive = flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || f === "--recursive");
	if (!recursive) return undefined;

	for (const raw of targets) {
		const target = raw.replace(/^['"]|['"]$/g, "");

		if (
			target === "/" ||
			target === "/*" ||
			target === "*" ||
			target === "~" ||
			target.startsWith("~/") ||
			target === "$HOME" ||
			target.startsWith("$HOME/")
		) {
			return "禁止递归删除根目录/家目录";
		}
		if (target === "." || target === "..") return "禁止递归删除当前目录/上级目录";

		const absolute = pathResolve(cwd, target);
		const inside = [cwd, worktreeRoot()].some((root) => {
			const relative = pathRelative(root, absolute);
			return relative === "" || (!relative.startsWith("..") && !isAbsolutePath(relative));
		});
		if (!inside) return "禁止递归删除项目/worktree 外的路径";
	}
	return undefined;
}

const BASH_RULES: Array<{ re: RegExp; reason: string }> = [
	{ re: /\bgit\s+(?:push|merge|checkout|switch|reset)\b[^;&|]*\bmaster\b/, reason: "master 分支冻结，需要人工操作" },
	{ re: /\bgit\s+branch\s+(?:-D|-d|--delete)\b[^;&|]*\bmaster\b/, reason: "master 分支冻结，需要人工操作" },
	{ re: /\bsudo\b/, reason: "sudo 需要人工执行" },
	{ re: /\bgit\s+push\b[^;&|]*\s(?:--force(?:-with-lease)?|-f)(?:\s|$)/, reason: "禁止 force push" },
	{ re: /\bgit\s+reset\s+--hard\b/, reason: "禁止 git reset --hard，会丢失未提交改动" },
	{ re: /\bgit\s+clean\s+-[a-z]*[fd]/, reason: "禁止 git clean，会删除未跟踪文件" },
	{ re: /\bchmod\s+(?:-R\s+)?777\b/, reason: "禁止 chmod 777" },
	{ re: /\b(?:mkfs|shred)\b/, reason: "禁止格式化/粉碎磁盘" },
	{ re: /\bdd\s+if=/, reason: "禁止 dd 写入设备" },
	{ re: /(?:^|[;&|]\s*)(?:shutdown|reboot|halt)\b/, reason: "禁止关机/重启" },
	{ re: /\bcurl\b[^;|&]*\|\s*(?:ba|z|k)?sh\b/, reason: "禁止 curl | sh" },
	{ re: /(?:^|\s)(?:>|>>)\s*\S*\.env\b/, reason: "禁止用重定向覆盖 .env" },
	{ re: /\btee\s+(?:-a\s+)?\S*\.env\b/, reason: "禁止用 tee 写 .env" },
	// master 冻结：任何修改性操作都需要人工。
];

/** 检查一条 bash 命令，返回拦截理由；放行返回 undefined。 */
export function checkBash(command: string, cwd: string): string | undefined {
	for (const segment of command.split(/[;&|]+/)) {
		const deleteReason = checkRecursiveDelete(segment, cwd);
		if (deleteReason) return deleteReason;
	}
	for (const rule of BASH_RULES) {
		if (rule.re.test(command)) return rule.reason;
	}
	return undefined;
}

// 用 node:path 的最小封装，方便测试时替换或将来做跨平台处理。

function pathResolve(cwd: string, target: string): string {
	return path.resolve(cwd, target);
}

function pathRelative(cwd: string, absolute: string): string {
	return path.relative(cwd, absolute);
}

function isAbsolutePath(p: string): boolean {
	return path.isAbsolute(p);
}
