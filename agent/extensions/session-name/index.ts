/**
 * 会话名：在页脚和终端标题常驻显示当前会话名，并提供 /name 命令。
 *
 * - 名字存在 session_info 条目里，resume / fork 后自动恢复
 * - 没名字时用首条用户消息自动命名，不调用模型
 * - 非交互模式（-p / --json）跳过所有 UI 调用
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "session-name";
const STATUS_MAX_COLUMNS = 30;
const AUTO_NAME_MAX_COLUMNS = 24;
const TITLE_MAX_COLUMNS = 40;
const EMPTY_LABEL = "(未命名)";

/** 全角/宽字符占两列；只覆盖常见范围，够用即可。 */
function charWidth(codePoint: number): number {
	if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
	const wide =
		(codePoint >= 0x1100 && codePoint <= 0x115f) ||
		(codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
		(codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
		(codePoint >= 0xf900 && codePoint <= 0xfaff) ||
		(codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
		(codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
		(codePoint >= 0xff00 && codePoint <= 0xff60) ||
		(codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
		(codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
		(codePoint >= 0x20000 && codePoint <= 0x3fffd);
	return wide ? 2 : 1;
}

/** 按终端显示列宽截断，超出部分用 … 结尾。 */
export function truncateByColumns(text: string, maxColumns: number): string {
	let width = 0;
	let result = "";
	for (const char of text) {
		const w = charWidth(char.codePointAt(0) ?? 0);
		if (width + w > maxColumns) return `${result}…`;
		width += w;
		result += char;
	}
	return result;
}

/** 清洗成单行：去掉控制字符、换行，压缩连续空白。 */
export function cleanName(text: string): string {
	return text
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** 从首条用户消息推导会话名。 */
export function deriveName(prompt: string): string | undefined {
	const line = cleanName(prompt);
	if (!line) return undefined;
	return truncateByColumns(line, AUTO_NAME_MAX_COLUMNS);
}

function render(pi: ExtensionAPI, ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	const raw = pi.getSessionName();
	const label = raw ? truncateByColumns(cleanName(raw), STATUS_MAX_COLUMNS) : EMPTY_LABEL;
	ctx.ui.setStatus(STATUS_KEY, label);
	ctx.ui.setTitle(`pi · ${truncateByColumns(label, TITLE_MAX_COLUMNS)}`);
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("name", {
		description: "查看或设置当前会话名（/name <文字>）",
		handler: async (args, ctx) => {
			const next = cleanName(args);
			if (!next) {
				const current = pi.getSessionName();
				ctx.ui.notify(current ? `会话：${current}` : "当前会话尚未命名", "info");
				render(pi, ctx);
				return;
			}
			pi.setSessionName(next);
			ctx.ui.notify(`会话已命名为：${next}`, "info");
			render(pi, ctx);
		},
	});

	pi.on("session_start", async (_event, ctx) => render(pi, ctx));
	pi.on("session_info_changed", async (_event, ctx) => render(pi, ctx));
	pi.on("before_agent_start", async (event, ctx) => {
		if (event.messageType !== "user") return;
		if (pi.getSessionName()) return;
		const derived = deriveName(event.prompt ?? "");
		if (!derived) return;
		pi.setSessionName(derived);
		render(pi, ctx);
	});
}
