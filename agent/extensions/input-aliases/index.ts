/**
 * 输入别名：用 `%%` 前缀快速调用提示词模板。
 *
 *   %%r [关注点]  → /review
 *   %%f [线索]    → /fix
 *   %%e [路径]    → /explain
 *
 * 只做文本改写，展开仍交给 Pi 的模板机制，单一事实来源在 agent/prompts/。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ALIASES: Record<string, string> = {
	r: "/review",
	f: "/fix",
	e: "/explain",
};

const PATTERN = /^%%([a-zA-Z]+)(?:\s+([\s\S]*))?$/;

/** 把 `%%r 并发` 展开成 `/review 并发`；不是别名则返回 undefined。 */
export function expandAlias(text: string): string | undefined {
	const match = text.trim().match(PATTERN);
	if (!match) return undefined;
	const command = ALIASES[match[1].toLowerCase()];
	if (!command) return undefined;
	const args = (match[2] ?? "").trim();
	return args ? `${command} ${args}` : command;
}

export default function (pi: ExtensionAPI) {
	pi.on("input", async (event, ctx) => {
		const expanded = expandAlias(event.text);
		if (expanded) return { action: "transform", text: expanded };

		const match = event.text.trim().match(PATTERN);
		if (match) {
			ctx.ui.notify(`未知别名 %%${match[1]}，可用：${Object.keys(ALIASES).join(", ")}`, "warning");
			return { action: "handled" };
		}
		return undefined;
	});
}
