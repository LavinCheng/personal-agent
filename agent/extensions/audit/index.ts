/**
 * 审计留痕：把关键动作写进 agent/audit.log（JSONL）。
 *
 * 记录：会话开始/结束（含 reload）、危险或高影响工具调用及其结果、子 agent 与 worktree 操作。
 * 只写本地，不进 git；用 /audit 查看最近记录。
 */
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const MAX_EXCERPT = 300;

export function auditPath(agentDir: string): string {
	return process.env.PA_AUDIT_FILE ?? path.join(agentDir, "audit.log");
}

const MUTATING_BASH =
	/\bgit\s+(?:merge|commit|push|worktree|checkout|switch|branch|tag|stash|reset|clean)\b|\brm\s+-[a-z]*[rf]/;

const WATCHED_TOOLS = new Set(["worktree_create", "worktree_remove", "session_restart", "reload_now", "subagent"]);

export function shouldAuditTool(toolName: string, input: unknown): boolean {
	if (WATCHED_TOOLS.has(toolName)) return true;
	if (toolName !== "bash") return false;
	const command = (input as { command?: string } | undefined)?.command ?? "";
	return MUTATING_BASH.test(command);
}

export function excerpt(text: string, limit = MAX_EXCERPT): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > limit ? `${oneLine.slice(0, limit)}…` : oneLine;
}

export async function appendAudit(file: string, entry: Record<string, unknown>): Promise<void> {
	await mkdir(path.dirname(file), { recursive: true });
	await appendFile(file, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`, "utf8");
}

export async function readAudit(file: string, limit = 10): Promise<string[]> {
	try {
		const lines = (await readFile(file, "utf8")).split("\n").filter(Boolean);
		return lines.slice(-limit);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

export default function (pi: ExtensionAPI) {
	const file = auditPath(getAgentDir());
	const log = (entry: Record<string, unknown>) => {
		void appendAudit(file, entry).catch(() => {
			// 留痕失败不能影响主流程
		});
	};

	pi.on("session_start", async (event) => {
		log({ event: "session_start", reason: (event as { reason?: string }).reason ?? "unknown" });
	});

	pi.on("session_shutdown", async (event) => {
		log({ event: "session_shutdown", reason: (event as { reason?: string }).reason ?? "unknown" });
	});

	pi.on("tool_call", async (event) => {
		if (!shouldAuditTool(event.toolName, event.input)) return;
		const input = event.input as { command?: string; path?: string; branch?: string; task?: string };
		log({
			event: "tool_call",
			tool: event.toolName,
			detail: excerpt(input.command ?? input.branch ?? input.path ?? input.task ?? ""),
		});
	});

	pi.on("tool_result", async (event) => {
		if (!shouldAuditTool(event.toolName, event.input)) return;
		const text = (event.content ?? [])
			.map((block) => (block.type === "text" ? block.text : ""))
			.join(" ")
			.trim();
		log({
			event: "tool_result",
			tool: event.toolName,
			isError: event.isError,
			detail: excerpt(text),
		});
	});

	pi.registerCommand("audit", {
		description: "查看最近的关键动作记录（/audit [条数]）",
		handler: async (args: string, ctx: ExtensionContext) => {
			const limit = Number(args.trim()) || 10;
			try {
				const lines = await readAudit(file, limit);
				ctx.ui.notify(lines.length === 0 ? "还没有审计记录" : lines.join("\n"), "info");
			} catch (error) {
				ctx.ui.notify(`读取失败：${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});
}
