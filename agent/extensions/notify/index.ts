/**
 * 完成通知：整轮任务结束时发一条系统通知。
 *
 * - 只在交互模式、且本轮耗时超过阈值时通知，避免几十秒的小活也响
 * - macOS 走 osascript；失败时退化为终端 OSC 777 转义
 * - 阈值可用 PA_NOTIFY_SECONDS 覆盖，设 0 表示每次都通知
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";

const DEFAULT_THRESHOLD_SECONDS = 15;

export function thresholdSeconds(env: NodeJS.ProcessEnv = process.env): number {
	const raw = Number(env.PA_NOTIFY_SECONDS);
	return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_THRESHOLD_SECONDS;
}

export function formatDuration(ms: number): string {
	const total = Math.round(ms / 1000);
	if (total < 60) return `${total} 秒`;
	return `${Math.floor(total / 60)} 分 ${total % 60} 秒`;
}

/** 去掉会破坏 osascript / 转义序列的字符。 */
export function sanitize(text: string): string {
	return text.replace(/["\\\n\r]/g, " ").trim();
}

function sendAppleScript(title: string, body: string): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile(
			"osascript",
			["-e", `display notification "${sanitize(body)}" with title "${sanitize(title)}"`],
			(error) => (error ? reject(error) : resolve()),
		);
	});
}

function sendOsc(title: string, body: string): void {
	process.stdout.write(`\x1b]777;notify;${sanitize(title)};${sanitize(body)}\x07`);
}

async function notify(title: string, body: string): Promise<void> {
	if (process.platform === "darwin") {
		try {
			await sendAppleScript(title, body);
			return;
		} catch {
			// 没有 osascript 权限时退回终端通知
		}
	}
	sendOsc(title, body);
}

export default function (pi: ExtensionAPI) {
	let startedAt: number | undefined;

	pi.on("agent_start", async () => {
		startedAt = Date.now();
	});

	pi.on("agent_settled", async (_event, ctx: ExtensionContext) => {
		if (!ctx.hasUI || startedAt === undefined) return;

		const elapsed = Date.now() - startedAt;
		startedAt = undefined;
		if (elapsed < thresholdSeconds() * 1000) return;

		const session = pi.getSessionName() ?? ctx.cwd.split("/").pop() ?? "pi";
		await notify(session, `任务完成 · ${formatDuration(elapsed)}`);
	});
}
