/**
 * 运行时控制：让模型自己触发 /reload。
 *
 * 工具不能直接 reload（Pi 的限制），所以采用文档推荐的桥接：
 * 工具只记请求 → 本轮结束后 agent_settled 发一条 "命令" 消息 → 命令上下文里执行 ctx.reload()。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
	let reloadRequested = false;

	pi.registerCommand("reload-now", {
		description: "立即重载扩展、技能、模板、主题与上下文文件",
		handler: async (_args, ctx) => {
			await ctx.reload();
			return;
		},
	});

	pi.registerTool({
		name: "reload_now",
		label: "Reload Now",
		description: "重载所有扩展与资源（改动扩展代码后使用）。本轮结束后生效。",
		parameters: Type.Object({}),
		async execute() {
			reloadRequested = true;
			return {
				content: [{ type: "text", text: "已安排重载：本轮结束后执行。" }],
				details: {},
				terminate: true,
			};
		},
	});

	pi.on("agent_settled", async () => {
		if (!reloadRequested) return;
		reloadRequested = false;
		pi.sendUserMessage("/reload-now", { expandPromptTemplates: true });
	});
}
