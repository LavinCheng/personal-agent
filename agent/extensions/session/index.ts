/**
 * 会话管理：worklog + handoff。
 *
 * - `/worklog <文字>` 追加一条进度记录
 * - `/handoff` 把 worklog 带进新会话，并让新会话继续推进
 * - `session_restart` 工具给模型用：记录请求，等本轮结束后触发 /handoff
 * - 上下文超过阈值时提醒换会话
 */
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";

const HEADER = "# 工作日志\n\n由 `/worklog` 追加；handoff 时整体带入新会话。\n";
const MAX_HANDOFF_CHARS = 6000;
const WARN_RATIO = 0.8;

export function worklogPath(agentDir: string): string {
	return process.env.PA_WORKLOG_FILE ?? path.join(agentDir, "worklog.md");
}

export async function readWorklog(file: string): Promise<string> {
	try {
		return (await readFile(file, "utf8")).trim();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
}

export async function appendWorklog(file: string, text: string): Promise<void> {
	const line = text.trim();
	if (!line) return;
	await mkdir(path.dirname(file), { recursive: true });
	let existing = "";
	try {
		existing = await readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	const prefix = existing ? (existing.endsWith("\n") ? "" : "\n") : HEADER;
	await appendFile(file, `${prefix}- ${new Date().toISOString().slice(0, 16).replace("T", " ")} ${line}\n`, "utf8");
}

export function clipWorklog(content: string, max = MAX_HANDOFF_CHARS): string {
	const trimmed = content.trim();
	if (trimmed.length <= max) return trimmed;
	return `…（较早内容已省略）\n${trimmed.slice(-max)}`;
}

export function contextRatio(used: number | undefined, window: number | undefined): number {
	if (!used || !window) return 0;
	return used / window;
}

export default function (pi: ExtensionAPI) {
	const file = worklogPath(getAgentDir());
	let restartRequested = false;

	pi.registerCommand("worklog", {
		description: "记录一条工作日志（/worklog 内容）",
		handler: async (args: string, ctx: ExtensionContext) => {
			if (!args.trim()) {
				try {
					const content = await readWorklog(file);
					ctx.ui.notify(content ? clipWorklog(content, 1500) : "还没有工作日志", "info");
				} catch (error) {
					ctx.ui.notify(`读取失败：${error instanceof Error ? error.message : String(error)}`, "error");
				}
				return;
			}
			try {
				await appendWorklog(file, args);
				ctx.ui.notify("已记入工作日志", "info");
				return;
			} catch (error) {
				if (!ctx.hasUI) {
					// 非交互模式下没有 UI，退化为静默失败，避免打断任务
					return;
				}
				ctx.ui.notify(`写入失败：${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});

	pi.registerCommand("handoff", {
		description: "把工作日志带进新会话并继续",
		handler: async (_args: string, ctx) => {
			let worklog = "";
			try {
				worklog = await readWorklog(file);
			} catch {
				// 读不到就空手交接，至少不阻断
			}
			const summary = clipWorklog(worklog);
			const result = await ctx.newSession({
				parentSession: ctx.sessionManager.getSessionFile(),
				setup: async (sessionManager) => {
					if (summary) {
						sessionManager.appendMessage({
							role: "user",
							content: `<worklog>\n${summary}\n</worklog>`,
							timestamp: Date.now(),
						});
					}
				},
				withSession: async (next) => {
					await next.sendUserMessage(
						"继续之前的工作：先读 agent/worklog.md（如果存在），按里面的待办推进；完成后向我汇报当前进度。",
					);
				},
			});
			if (result.cancelled) {
				restartRequested = false;
			}
		},
	});

	pi.registerTool({
		name: "session_restart",
		label: "Session Restart",
		description:
			"在完成当前这轮后切换到新会话（带工作日志）。上下文接近上限、或任务阶段切换时使用；不要在任务中途调用。",
		parameters: Type.Object({
			note: Type.Optional(Type.String({ description: "交接备注，写入工作日志" })),
		}),
		async execute(_toolCallId, params) {
			restartRequested = true;
			if (params.note) {
				try {
					await appendWorklog(file, `handoff: ${params.note}`);
				} catch {
					// 写日志失败不影响切换
				}
			}
			return {
				content: [{ type: "text", text: "已安排会话切换：本轮结束后会进入新会话并带上工作日志。" }],
				details: {},
				terminate: true,
			};
		},
	});

	pi.on("agent_settled", async (_event, ctx) => {
		if (restartRequested) {
			restartRequested = false;
			pi.sendUserMessage("/handoff", { expandPromptTemplates: true });
			return;
		}
		const usage = ctx.getContextUsage();
		const ratio = contextRatio(usage?.tokens, ctx.model?.contextWindow);
		if (ctx.hasUI && ratio >= WARN_RATIO) {
			ctx.ui.notify(
				`上下文已用 ${Math.round(ratio * 100)}%，建议在完成当前任务后调用 session_restart 或 /handoff`,
				"warning",
			);
		}
	});

	pi.on("session_shutdown", async () => {
		restartRequested = false;
	});
}
