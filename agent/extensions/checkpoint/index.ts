/**
 * 检查点：每轮开始前用 `git stash create` 快照工作区，/undo 恢复到最近一次快照。
 *
 * 只快照 git 已跟踪的文件；快照不改变工作区，也不会移动 HEAD。
 * /undo 不会删除本轮新建的未跟踪文件——需要手动处理，避免误删你自己的文件。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const MAX_CHECKPOINTS = 20;

type Checkpoint = { ref: string; at: number };

async function git(pi: ExtensionAPI, args: string[]): Promise<string> {
	try {
		const result = await pi.exec("git", args);
		return (result.stdout ?? "").trim();
	} catch {
		return "";
	}
}

export default function (pi: ExtensionAPI) {
	const checkpoints: Checkpoint[] = [];

	pi.on("turn_start", async () => {
		if ((await git(pi, ["rev-parse", "--is-inside-work-tree"])) !== "true") return;
		if (!(await git(pi, ["status", "--porcelain"]))) return;

		const ref = await git(pi, ["stash", "create"]);
		if (!ref) return;

		checkpoints.push({ ref, at: Date.now() });
		if (checkpoints.length > MAX_CHECKPOINTS) checkpoints.shift();
	});

	pi.registerCommand("undo", {
		description: "恢复到最近一次检查点（只影响已跟踪文件）",
		handler: async (_args: string, ctx: ExtensionContext) => {
			const checkpoint = checkpoints[checkpoints.length - 1];
			if (!checkpoint) {
				ctx.ui.notify("没有可用的检查点（本轮开始前工作区是干净的）", "info");
				return;
			}

			const when = new Date(checkpoint.at).toLocaleTimeString();
			const ok = ctx.hasUI
				? await ctx.ui.confirm(
						"恢复到检查点？",
						`将把已跟踪文件恢复到 ${when} 的状态（${checkpoint.ref.slice(0, 7)}）。本轮新建的文件不会被删除。`,
					)
				: false;
			if (!ok) {
				ctx.ui.notify("已取消", "info");
				return;
			}

			const result = await git(pi, ["restore", "--source", checkpoint.ref, "--worktree", "--staged", "--", "."]);
			checkpoints.pop();
			ctx.ui.notify(
				result ? `恢复失败：${result}` : `已恢复到 ${when} 的检查点`,
				result ? "error" : "info",
			);
		},
	});
}
