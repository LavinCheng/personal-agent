/**
 * Pi 扩展入口：把策略引擎接到 tool_call 事件上。
 *
 * 拦截发生在工具执行之前；返回的 reason 会作为错误结果回给模型。
 */
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { evaluate } from "./engine.ts";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (isToolCallEventType("bash", event)) {
			return evaluate("bash", event.input, ctx.cwd);
		}
		if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
			return evaluate(event.toolName, event.input, ctx.cwd);
		}
		return undefined;
	});
}
