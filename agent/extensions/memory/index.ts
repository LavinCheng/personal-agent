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
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const HEADER = "# 长期记忆\n\n由 `/remember` 追加，也可以手动编辑。只写跨会话仍然成立的事实和偏好。\n";

export function memoryPath(agentDir: string): string {
	return path.join(agentDir, "memory.md");
}

/** 只在文件不存在时返回空串；其他读错误（权限、路径是目录等）向上抛，避免把故障伪装成"没有记忆"。 */
export async function readMemory(file: string): Promise<string> {
	try {
		return (await readFile(file, "utf8")).trim();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
}

export async function appendMemory(file: string, text: string): Promise<void> {
	const line = text.trim().replace(/\s+/g, " ");
	if (!line) return;
	await mkdir(path.dirname(file), { recursive: true });

	// 只对"文件不存在"建表头；读失败直接抛，绝不覆盖已有记忆。
	let existing = "";
	try {
		existing = await readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}

	const prefix = existing
		? existing.endsWith("\n")
			? ""
			: "\n"
		: HEADER.endsWith("\n")
			? HEADER
			: `${HEADER}\n`;
	await appendFile(file, `${prefix}- ${line}\n`, "utf8");
}

const MAX_INJECT_CHARS = 4000;

export function buildMemoryMessage(content: string): string | undefined {
	const trimmed = content.trim();
	if (!trimmed) return undefined;
	// 保留尾部：最新条目追加在文件末尾，截头会把刚记的东西丢掉。
	const clipped =
		trimmed.length > MAX_INJECT_CHARS
			? `…（已省略前 ${trimmed.length - MAX_INJECT_CHARS} 字）\n${trimmed.slice(-MAX_INJECT_CHARS)}`
			: trimmed;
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
			try {
				await appendMemory(file, args);
			} catch (error) {
				ctx.ui.notify(`写入失败：${error instanceof Error ? error.message : String(error)}`, "error");
				return;
			}
			ctx.ui.notify("已记入长期记忆", "info");
		},
	});

	pi.registerCommand("memory", {
		description: "查看当前长期记忆",
		handler: async (_args: string, ctx: ExtensionContext) => {
			try {
				const content = await readMemory(file);
				if (!content) {
					ctx.ui.notify("还没有长期记忆", "info");
					return;
				}
				const note = content.length > 1500 ? `（共 ${content.length} 字，显示前 1500 字）` : "";
				ctx.ui.notify(`${note}${content.slice(0, 1500)}`, "info");
			} catch (error) {
				ctx.ui.notify(`读取失败：${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});

	pi.on("context", async (event) => {
		let content: string;
		try {
			content = await readMemory(file);
		} catch {
			// 读失败时不注入，避免把损坏内容喂给模型；错误由 /memory 暴露。
			return;
		}
		const message = buildMemoryMessage(content);
		if (!message) return;
		return {
			messages: [{ role: "user", content: message, timestamp: Date.now() }, ...event.messages],
		};
	});
}
