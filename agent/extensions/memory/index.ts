/**
 * 长期记忆。
 *
 * - 记忆存放在 `<agent-dir>/memory.md`，人可以直接编辑
 * - 每次请求前通过 context 事件注入（不进会话历史，不会越积越多）
 * - `/remember <文字>` 追加一条，`/memory` 查看
 *
 * 故意不做"自动总结"：模型总结会悄悄写进错误结论，记忆宁少勿脏。
 */
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const HEADER = "# 长期记忆\n\n由 `/remember` 追加，也可以手动编辑。只写跨会话仍然成立的事实和偏好。\n";

export function memoryPath(agentDir: string): string {
	return path.join(agentDir, "memory.md");
}

export async function readMemory(file: string): Promise<string> {
	try {
		return (await readFile(file, "utf8")).trim();
	} catch {
		return "";
	}
}

export async function appendMemory(file: string, text: string): Promise<void> {
	const line = text.trim().replace(/\s+/g, " ");
	if (!line) return;
	await mkdir(path.dirname(file), { recursive: true });
	let current = "";
	try {
		current = await readFile(file, "utf8");
	} catch {
		current = HEADER;
	}
	if (!current.trim()) current = HEADER;
	if (!current.endsWith("\n")) current += "\n";
	const next = `${current}- ${line}\n`;
	// 用写回而不是追加，保证首次创建时就带表头
	await writeFile(file, next, "utf8");
}

const MAX_INJECT_CHARS = 4000;

export function buildMemoryMessage(content: string): string | undefined {
	const trimmed = content.trim();
	if (!trimmed) return undefined;
	const clipped = trimmed.length > MAX_INJECT_CHARS ? `${trimmed.slice(0, MAX_INJECT_CHARS)}\n…（已截断）` : trimmed;
	return `<memory>\n以下是用户维护的长期记忆，按需参考，不要逐条复述：\n\n${clipped}\n</memory>`;
}

export default function (pi: ExtensionAPI) {
	const file = process.env.PA_MEMORY_FILE ?? memoryPath(getAgentDir());

	pi.registerCommand("remember", {
		description: "追加一条长期记忆（/remember 内容）",
		handler: async (args: string, ctx: ExtensionContext) => {
			if (!args.trim()) {
				ctx.ui.notify("用法：/remember <要记住的内容>", "info");
				return;
			}
			await appendMemory(file, args);
			ctx.ui.notify("已记入长期记忆", "info");
		},
	});

	pi.registerCommand("memory", {
		description: "查看当前长期记忆",
		handler: async (_args: string, ctx: ExtensionContext) => {
			const content = await readMemory(file);
			ctx.ui.notify(content ? content.slice(0, 1500) : "还没有长期记忆", "info");
		},
	});

	pi.on("context", async (event) => {
		const content = await readMemory(file);
		const message = buildMemoryMessage(content);
		if (!message) return;
		return {
			messages: [{ role: "user", content: message, timestamp: Date.now() }, ...event.messages],
		};
	});
}
