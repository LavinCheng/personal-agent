/**
 * subagent：把子任务交给一个独立的 Pi 进程，隔离上下文。
 *
 * 子进程用 --no-session 临时会话，只把最终文本回传，不污染主会话历史。
 * 角色前缀决定它做什么（规划 / 执行 / 评审），不做工具集限制——限制靠提示词。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir, getPackageDir } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import path from "node:path";
import { Type } from "typebox";

const DEFAULT_TIMEOUT_SECONDS = 180;
const MAX_OUTPUT_CHARS = 20_000;

const ROLE_PROMPTS: Record<string, string> = {
	executor: "你是执行者。完成任务，最小改动，最后报告：改了哪些文件、为什么、如何验证。",
	planner: "你是规划者。只读探索，不要修改文件。输出编号计划：目标 / 涉及文件 / 验收标准 / 风险。",
	reviewer: "你是评审者。只评审，不要修改文件。按 阻断 / 建议 / 可选 输出问题，附 文件:行号。",
};

export function buildPrompt(role: string, task: string): string {
	const prefix = ROLE_PROMPTS[role] ?? ROLE_PROMPTS.executor;
	return `${prefix}\n\n任务：\n${task.trim()}`;
}

export function buildArgs(cliPath: string, prompt: string, agentDir: string): string[] {
	return [cliPath, "--agent-dir", agentDir, "--no-session", "-p", prompt];
}

export function truncateOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
	const trimmed = text.trim();
	return trimmed.length > limit ? `${trimmed.slice(0, limit)}\n…（已截断）` : trimmed;
}

function cliPath(): string {
	return process.env.PA_SUBAGENT_BIN ?? path.join(getPackageDir(), "dist", "bundle", "cli.js");
}

export type RunSubagentOptions = {
	signal?: AbortSignal;
	/** 每 2 秒回调一次，用于给 TUI 发进度。 */
	onProgress?: (seconds: number) => void;
};

export function runSubagent(
	prompt: string,
	cwd: string,
	timeoutSeconds: number,
	options: RunSubagentOptions = {},
): Promise<{ text: string; code: number }> {
	return new Promise((resolve) => {
		const startedAt = Date.now();
		const child = spawn(process.execPath, buildArgs(cliPath(), prompt, getAgentDir()), {
			cwd,
			stdio: ["ignore", "pipe", "pipe"],
			timeout: timeoutSeconds * 1000,
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		const finish = (result: { text: string; code: number }) => {
			if (settled) return;
			settled = true;
			clearInterval(timer);
			options.signal?.removeEventListener("abort", onAbort);
			resolve(result);
		};
		const onAbort = () => {
			child.kill("SIGTERM");
			finish({ text: "子 agent 已取消", code: 130 });
		};
		const timer = setInterval(() => {
			options.onProgress?.(Math.round((Date.now() - startedAt) / 1000));
		}, 2000);

		child.stdout.on("data", (chunk) => {
			stdout += String(chunk);
		});
		child.stderr.on("data", (chunk) => {
			stderr += String(chunk);
		});
		child.on("error", (error) => finish({ text: `子进程启动失败：${error.message}`, code: 1 }));
		child.on("close", (code) => {
			const output = stdout.trim() || stderr.trim();
			finish({ text: output, code: code ?? 1 });
		});
		if (options.signal) {
			if (options.signal.aborted) onAbort();
			else options.signal.addEventListener("abort", onAbort, { once: true });
		}
	});
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description:
			"把一个相对独立的任务交给子 agent 执行，返回它的最终结论。适合大范围调研、独立评审、彼此不依赖的并行任务；简单改动不要用。",
		parameters: Type.Object({
			task: Type.String({ description: "交给子 agent 的任务描述" }),
			role: Type.Optional(
				Type.Union([Type.Literal("executor"), Type.Literal("planner"), Type.Literal("reviewer")], {
					description: "角色：executor 执行（默认）、planner 规划、reviewer 评审",
				}),
			),
			timeout_seconds: Type.Optional(Type.Number({ description: "超时秒数，默认 180", minimum: 10, maximum: 900 })),
		}),
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			if (signal?.aborted) {
				return { content: [{ type: "text", text: "已取消" }], details: {}, isError: true };
			}
			const prompt = buildPrompt(params.role ?? "executor", params.task);
			const role = params.role ?? "executor";
			const { text, code } = await runSubagent(prompt, ctx.cwd, params.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS, {
				signal,
				onProgress: (seconds) => {
					onUpdate?.({
						content: [{ type: "text", text: `${role} 子 agent 运行中… ${seconds}s` }],
						details: { role, seconds },
					});
				},
			});
			const body = truncateOutput(text) || "（子 agent 没有输出）";
			return {
				content: [{ type: "text", text: code === 0 ? body : `子 agent 失败（退出码 ${code}）：\n${body}` }],
				details: { role: params.role ?? "executor", code },
				isError: code !== 0,
			};
		},
	});
}
