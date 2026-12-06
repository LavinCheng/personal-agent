/**
 * 策略引擎：把工具调用分发给对应策略。
 *
 * 加一类新策略时只改这里和 policies/ 下的文件，Pi 接线（index.ts）不动。
 */
import { checkBash } from "./policies/bash.ts";
import { checkPath } from "./policies/paths.ts";

export type Decision = { block: true; reason: string };

const PATH_TOOLS = new Set(["write", "edit"]);

/** 对一次工具调用做策略判断；放行返回 undefined。 */
export function evaluate(
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
): Decision | undefined {
	if (toolName === "bash") {
		const reason = checkBash(String(input.command ?? ""), cwd);
		return reason ? { block: true, reason } : undefined;
	}

	if (PATH_TOOLS.has(toolName)) {
		const reason = checkPath(String(input.path ?? ""), cwd);
		return reason ? { block: true, reason } : undefined;
	}

	return undefined;
}
