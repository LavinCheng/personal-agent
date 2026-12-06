/**
 * 会话树：列出所有会话，标出当前会话的父/子关系，选中后在新 iTerm2 窗口打开。
 *
 * Pi 的 TUI 没有右侧停靠区，所以用 /sessions 或 Ctrl+S 弹出列表；
 * 打开会话走新窗口，不影响当前窗口里正在跑的 agent。
 */
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";

export type SessionMeta = {
	id: string;
	file: string;
	name?: string;
	cwd?: string;
	firstPrompt?: string;
};

export type SessionLink = { childId: string; parentId?: string; role?: string; task?: string };

export type SessionRow = {
	label: string;
	file: string;
	marker: "current" | "parent" | "child" | "other";
};

export function sessionsRoot(agentDir: string): string {
	return path.join(agentDir, "sessions");
}

export function linksPath(agentDir: string): string {
	return process.env.PA_SESSION_LINKS ?? path.join(agentDir, "session-links.json");
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((block) => (block as { type?: string })?.type === "text")
		.map((block) => String((block as { text?: string }).text ?? ""))
		.join("\n");
}

export async function readSessionMeta(file: string): Promise<SessionMeta | undefined> {
	let raw: string;
	try {
		raw = await readFile(file, "utf8");
	} catch {
		return undefined;
	}
	const meta: SessionMeta = { id: path.basename(file, ".jsonl"), file };
	for (const line of raw.split("\n").slice(0, 200)) {
		let entry: { type?: string; id?: string; cwd?: string; name?: string; message?: { role?: string; content?: unknown } };
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (entry.type === "session") {
			meta.id = entry.id ?? meta.id;
			meta.cwd = entry.cwd;
		} else if (entry.type === "session_info" && entry.name) {
			meta.name = entry.name;
		} else if (entry.type === "message" && entry.message?.role === "user" && !meta.firstPrompt) {
			const text = textOf(entry.message.content).trim();
			if (text) meta.firstPrompt = text;
		}
	}
	return meta;
}

export async function loadSessions(agentDir: string): Promise<SessionMeta[]> {
	const root = sessionsRoot(agentDir);
	const sessions: SessionMeta[] = [];
	let dirs: string[] = [];
	try {
		dirs = await readdir(root);
	} catch {
		return sessions;
	}
	for (const dir of dirs) {
		let files: string[] = [];
		try {
			files = await readdir(path.join(root, dir));
		} catch {
			continue;
		}
		for (const name of files) {
			if (!name.endsWith(".jsonl")) continue;
			const meta = await readSessionMeta(path.join(root, dir, name));
			if (meta) sessions.push(meta);
		}
	}
	return sessions.sort((a, b) => (a.file < b.file ? 1 : -1));
}

export async function loadLinks(agentDir: string): Promise<SessionLink[]> {
	try {
		const parsed = JSON.parse(await readFile(linksPath(agentDir), "utf8"));
		return Array.isArray(parsed?.links) ? parsed.links : [];
	} catch {
		return [];
	}
}

function short(text: string | undefined, width = 36): string {
	if (!text) return "(无首条消息)";
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > width ? `${oneLine.slice(0, width)}…` : oneLine;
}

function labelOf(meta: SessionMeta): string {
	return meta.name ?? short(meta.firstPrompt);
}

/** 当前会话、父、子排前面；其余按时间倒序。 */
export function buildRows(currentId: string, sessions: SessionMeta[], links: SessionLink[]): SessionRow[] {
	const byId = new Map(sessions.map((session) => [session.id, session]));
	const parentLink = links.find((link) => link.childId === currentId);
	const children = links.filter((link) => link.parentId === currentId);
	const rows: SessionRow[] = [];
	const push = (session: SessionMeta | undefined, marker: SessionRow["marker"]) => {
		if (!session) return;
		const prefix = marker === "current" ? "● " : marker === "parent" ? "↑ " : marker === "child" ? "  ↳ " : "    ";
		rows.push({ label: `${prefix}${labelOf(session)}  [${session.id.slice(0, 8)}]`, file: session.file, marker });
	};

	push(parentLink?.parentId ? byId.get(parentLink.parentId) : undefined, "parent");
	push(byId.get(currentId), "current");
	for (const link of children) push(byId.get(link.childId), "child");
	const shown = new Set(rows.map((row) => row.file));
	for (const session of sessions) {
		if (shown.has(session.file)) continue;
		push(session, "other");
	}
	return rows;
}

function escapeForAppleScript(text: string): string {
	return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** 在新 iTerm2 窗口里恢复指定会话。 */
export async function openInNewWindow(pi: ExtensionAPI, file: string, cwd: string | undefined): Promise<void> {
	const pa = path.resolve(process.cwd(), "bin", "pa");
	const command = `cd "${cwd ?? process.cwd()}" && "${pa}" --session "${file}"`;
	const script = [
		'tell application "iTerm2"',
		"  set newWindow to (create window with default profile)",
		"  tell current session of newWindow",
		`    write text "${escapeForAppleScript(command)}"`,
		"  end tell",
		"end tell",
	].join("\n");
	await pi.exec("osascript", ["-e", script]);
}

export default function (pi: ExtensionAPI) {
	const agentDir = getAgentDir();

	async function pick(ctx: ExtensionContext): Promise<void> {
		if (ctx.mode !== "tui") {
			ctx.ui.notify("会话树只能在交互模式下使用", "error");
			return;
		}
		const currentId = ctx.sessionManager.getSessionId();
		const [sessions, links] = await Promise.all([loadSessions(agentDir), loadLinks(agentDir)]);
		const rows = buildRows(currentId, sessions, links);
		if (rows.length === 0) {
			ctx.ui.notify("还没有会话记录", "info");
			return;
		}
		const choice = await ctx.ui.select("会话（● 当前 · ↑ 父 · ↳ 子）", rows.map((row) => row.label));
		if (!choice) return;
		const row = rows.find((entry) => entry.label === choice);
		if (!row) return;
		const meta = sessions.find((session) => session.file === row.file);
		try {
			await openInNewWindow(pi, row.file, meta?.cwd);
			ctx.ui.notify(`已在新窗口打开 ${path.basename(row.file)}`, "info");
		} catch (error) {
			ctx.ui.notify(`打开失败：${error instanceof Error ? error.message : String(error)}`, "error");
		}
	}

	pi.registerCommand("sessions", {
		description: "列出所有会话，选中后在新 iTerm2 窗口打开",
		handler: async (_args, ctx) => pick(ctx),
	});

	pi.registerShortcut("ctrl+s", {
		description: "打开会话树（新窗口跳转）",
		handler: async (ctx) => pick(ctx),
	});

	pi.registerTool({
		name: "session_list",
		label: "Session List",
		description: "列出所有会话及其父/子关系，供模型了解有哪些可跳转的会话。",
		parameters: Type.Object({}),
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
			const currentId = ctx.sessionManager.getSessionId();
			const [sessions, links] = await Promise.all([loadSessions(agentDir), loadLinks(agentDir)]);
			const rows = buildRows(currentId, sessions, links);
			return { content: [{ type: "text", text: rows.map((row) => row.label).join("\n") || "没有会话" }], details: {} };
		},
	});
}
