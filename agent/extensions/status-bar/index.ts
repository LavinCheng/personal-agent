/**
 * 状态栏：在页脚显示当前模型和思考等级，随 /model、/thinking 变化实时更新。
 *
 * 只占一个状态槽（model-info），不和会话名、模式状态抢位置。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "model-info";

export function formatStatus(modelId: string | undefined, thinking: string | undefined): string {
	const model = modelId?.trim() || "no-model";
	const level = thinking?.trim() || "off";
	return `${model} · ${level}`;
}

function render(pi: ExtensionAPI, ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	const text = formatStatus(ctx.model?.id, ctx.thinkingLevel);
	ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("dim", text));
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => render(pi, ctx));
	pi.on("model_select", async (_event, ctx) => render(pi, ctx));
	pi.on("thinking_level_select", async (_event, ctx) => render(pi, ctx));
}
