/**
 * subagent：后台子 agent。
 *
 * 默认不阻塞：启动后立即返回 id，主 agent 可以继续对话、再起更多子 agent。
 * 每个子 agent 在独立 Pi 进程里跑（--no-session），只把最终文本写回结果文件。
 *
 * - 运行时在页脚上方显示存活任务与耗时
 * - 完成时发系统通知，并通过 sendMessage 把摘要交给主 agent（auto_wake 可选）
 * - 提供 subagent_status / subagent_result / subagent_cancel 三个工具
 */
import { type ExtensionAPI, type ExtensionContext, getAgentDir, getPackageDir } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";

const DEFAULT_TIMEOUT_SECONDS = 180;
const MAX_OUTPUT_CHARS = 20_000;
const MAX_JOBS = 4;
const WIDGET_KEY = "subagents";

/** 子 agent 的工具白名单：能干活，但不能编排、不能切会话、不能改运行环境。 */
export const DEFAULT_CHILD_TOOLS = "read,bash,edit,write,grep,find,ls,code_search";

function childTools(): string {
	return process.env.PA_SUBAGENT_TOOLS ?? DEFAULT_CHILD_TOOLS;
}

const ROLE_PROMPTS: Record<string, string> = {
	executor: "你是执行者。完成任务，最小改动，最后报告：改了哪些文件、为什么、如何验证。",
	planner: "你是规划者。只读探索，不要修改文件。输出编号计划：目标 / 涉及文件 / 验收标准 / 风险。",
	reviewer: "你是评审者。只评审，不要修改文件。按 阻断 / 建议 / 可选 输出问题，附 文件:行号。",
};

export function buildPrompt(role: string, task: string): string {
	const prefix = ROLE_PROMPTS[role] ?? ROLE_PROMPTS.executor;
	return `${prefix}\n\n任务：\n${task.trim()}`;
}

export function buildArgs(
	cliPath: string,
	prompt: string,
	agentDir: string,
	options: {
		persistSession?: boolean;
		name?: string;
		tools?: string;
		sessionId?: string;
		appendSystemPrompt?: string;
	} = {},
): string[] {
	const args = [cliPath, "--agent-dir", agentDir, "--tools", options.tools ?? childTools()];
	// 子 agent 默认拥有独立会话，便于在会话列表里回看与跳转。
	if (options.persistSession === false) {
		args.push("--no-session");
	} else {
		if (options.sessionId) args.push("--session-id", options.sessionId);
		if (options.name) args.push("--name", options.name);
	}
	if (options.appendSystemPrompt) args.push("--append-system-prompt", options.appendSystemPrompt);
	args.push("-p", prompt);
	return args;
}

export type SessionLink = {
	childId: string;
	parentId?: string;
	role: string;
	task: string;
	createdAt: string;
};

export function sessionLinksPath(agentDir: string): string {
	return process.env.PA_SESSION_LINKS ?? path.join(agentDir, "session-links.json");
}

/** 记录父子关系，双向链接的单一事实来源。 */
export async function recordSessionLink(file: string, link: SessionLink): Promise<void> {
	let data: { links: SessionLink[] } = { links: [] };
	try {
		const parsed = JSON.parse(await readFile(file, "utf8"));
		if (Array.isArray(parsed?.links)) data = parsed;
	} catch {
		// 文件不存在或损坏时重建
	}
	data.links = data.links.filter((entry) => entry.childId !== link.childId).slice(-199);
	data.links.push(link);
	await mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.tmp-${process.pid}`;
	await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
	await rename(temp, file);
}

export function truncateOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
	const trimmed = text.trim();
	return trimmed.length > limit ? `${trimmed.slice(0, limit)}\n…（已截断）` : trimmed;
}

function cliPath(): string {
	return process.env.PA_SUBAGENT_BIN ?? path.join(getPackageDir(), "dist", "bundle", "cli.js");
}

/** 结果文件轮转：只保留最近 keep 个，避免无限增长。 */
export async function pruneOutputs(dir: string, keep = 50): Promise<number> {
	try {
		const names = (await readdir(dir)).filter((name) => name.endsWith(".md"));
		const entries = await Promise.all(
			names.map(async (name) => ({ name, mtime: (await stat(path.join(dir, name))).mtimeMs })),
		);
		const excess = entries.sort((a, b) => b.mtime - a.mtime).slice(keep);
		await Promise.all(excess.map((entry) => unlink(path.join(dir, entry.name)).catch(() => {})));
		return excess.length;
	} catch {
		return 0;
	}
}

function shortId(): string {
	return Math.random().toString(36).slice(2, 6);
}

type Status = "running" | "done" | "failed" | "cancelled";

type Job = {
	id: string;
	role: string;
	task: string;
	child: ReturnType<typeof spawn>;
	startedAt: number;
	status: Status;
	output: string;
	code?: number;
	outputPath: string;
	settled: Promise<void>;
	markSettled: () => void;
};

function formatDuration(ms: number): string {
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m${seconds % 60}s`;
}

export class SubagentManager {
	private jobs = new Map<string, Job>();
	private ticker: ReturnType<typeof setInterval> | undefined;
	private ctx: ExtensionContext | undefined;
	private readonly pi: ExtensionAPI;
	private readonly autoWake: boolean;
	private readonly outputDir: string;
	private readonly linkFile: string;
	private pending: Job[] = [];
	private wakeTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(pi: ExtensionAPI, options: { autoWake?: boolean } = {}) {
		this.pi = pi;
		// 默认完成后唤醒主 agent 做一次汇报；PA_SUBAGENT_AUTO_WAKE=0 关闭。
		this.autoWake = options.autoWake ?? process.env.PA_SUBAGENT_AUTO_WAKE !== "0";
		this.outputDir = process.env.PA_SUBAGENT_DIR ?? path.join(getAgentDir(), "subagents");
		this.linkFile = sessionLinksPath(getAgentDir());
		void pruneOutputs(this.outputDir, Number(process.env.PA_SUBAGENT_KEEP) || 50);
	}

	/** 记录最新上下文，用来更新 widget 和发通知。 */
	bind(ctx: ExtensionContext): void {
		this.ctx = ctx;
		this.renderWidget();
	}

	running(): Job[] {
		return [...this.jobs.values()].filter((job) => job.status === "running");
	}

	list(): Job[] {
		return [...this.jobs.values()];
	}

	start(input: {
		task: string;
		role?: string;
		timeoutSeconds?: number;
		cwd?: string;
		persistSession?: boolean;
		parentSessionId?: string;
	}): Job {
		if (this.running().length >= MAX_JOBS) {
			throw new Error(`同时最多 ${MAX_JOBS} 个子 agent，先等一个完成或取消`);
		}
		const role = input.role ?? "executor";
		const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
		const id = shortId();
		const job: Job = {
			id,
			role,
			task: input.task,
			child: undefined as never,
			startedAt: Date.now(),
			status: "running",
			output: "",
			outputPath: path.join(this.outputDir, `${id}.md`),
			settled: Promise.resolve(),
			markSettled: () => {},
		};
		job.settled = new Promise<void>((resolve) => {
			job.markSettled = resolve;
		});

		const prompt = buildPrompt(role, input.task);
		const childId = randomUUID();
		const identity = `你是子 agent（${role}#${id}）。父会话 ID：${input.parentSessionId ?? "unknown"}。完成后把结论交回父 agent；不要派生子 agent。`;
		void recordSessionLink(this.linkFile, {
			childId,
			parentId: input.parentSessionId,
			role,
			task: input.task,
			createdAt: new Date().toISOString(),
		}).catch(() => {});
		const child = spawn(
			process.execPath,
			buildArgs(cliPath(), prompt, getAgentDir(), {
				persistSession: input.persistSession,
				name: `subagent ${role}#${id}`,
				sessionId: childId,
				appendSystemPrompt: identity,
			}),
			{
				cwd: input.cwd,
				stdio: ["ignore", "pipe", "pipe"],
				timeout: timeoutSeconds * 1000,
			},
		);
		job.child = child;

		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => {
			stdout += String(chunk);
		});
		child.stderr.on("data", (chunk) => {
			stderr += String(chunk);
		});
		child.on("error", (error) => {
			void this.finish(job, "failed", `子进程启动失败：${error.message}`, 1);
		});
		child.on("close", (code) => {
			const text = stdout.trim() || stderr.trim();
			const status: Status = job.status === "cancelled" ? "cancelled" : code === 0 ? "done" : "failed";
			void this.finish(job, status, text, code ?? 1);
		});

		this.jobs.set(id, job);
		this.ensureTicker();
		this.renderWidget();
		return job;
	}

	async wait(id: string): Promise<Job> {
		const job = this.jobs.get(id);
		if (!job) throw new Error(`没有这个子 agent：${id}`);
		await job.settled;
		return job;
	}

	cancel(id: string): Job {
		const job = this.jobs.get(id);
		if (!job) throw new Error(`没有这个子 agent：${id}`);
		if (job.status === "running") {
			job.status = "cancelled";
			job.child.kill("SIGTERM");
			this.renderWidget();
		}
		return job;
	}

	cancelAll(): void {
		for (const job of this.jobs.values()) {
			if (job.status === "running") {
				job.status = "cancelled";
				job.child.kill("SIGTERM");
			}
		}
	}

	dispose(): void {
		this.cancelAll();
		if (this.ticker) clearInterval(this.ticker);
		this.ticker = undefined;
		if (this.wakeTimer) clearTimeout(this.wakeTimer);
		this.wakeTimer = undefined;
		this.pending = [];
		try {
			this.ctx?.ui.setWidget(WIDGET_KEY, undefined);
		} catch {
			// 会话已销毁时忽略
		}
	}

	private async finish(job: Job, status: Status, text: string, code: number): Promise<void> {
		if (job.status !== "running" && status !== "cancelled") return;
		job.status = status;
		job.code = code;
		job.output = text;
		job.markSettled();

		const body = `# ${job.role} · ${job.id}\n\n## 任务\n\n${job.task}\n\n## 输出\n\n${text || "(无输出)"}\n`;
		try {
			await mkdir(this.outputDir, { recursive: true });
			await writeFile(job.outputPath, body, "utf8");
		} catch {
			// 结果文件写失败不影响主流程，输出仍在内存里
		}

		this.renderWidget();
		this.notify(job);
		this.scheduleReport(job);
	}

	/** 3 秒内完成的多个子 agent 合并成一次汇报。 */
	private scheduleReport(job: Job): void {
		if (!this.autoWake || job.status === "cancelled") return;
		this.pending.push(job);
		if (this.wakeTimer) return;
		this.wakeTimer = setTimeout(() => {
			this.wakeTimer = undefined;
			void this.flushReport();
		}, 3000);
	}

	private async flushReport(): Promise<void> {
		const jobs = this.pending.splice(0).filter((job) => job.status !== "cancelled");
		if (jobs.length === 0) return;
		const body = jobs
			.map((job) => {
				const state = job.status === "done" ? "完成" : "失败";
				const excerpt = truncateOutput(job.output, 400);
				return `### ${job.role}#${job.id} ${state}（${formatDuration(Date.now() - job.startedAt)}）
任务：${job.task.slice(0, 80)}
结果文件：${job.outputPath}

${excerpt}`;
			})
			.join("\n\n---\n\n");
		try {
			await this.pi.sendMessage(
				{
					customType: "subagent-result",
					content: `后台子 agent 有 ${jobs.length} 个结果，请主动向用户简要汇报：结论、影响、建议下一步，不要等待用户询问，也不要粘贴全文。\n\n${body}`,
					display: true,
					details: { ids: jobs.map((job) => job.id) },
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
		} catch {
			// 主 agent 忙时交给队列，失败不影响结果文件
		}
	}

	private notify(job: Job): void {
		if (!this.ctx?.hasUI) return;
		const state = job.status === "done" ? "完成" : job.status === "cancelled" ? "已取消" : "失败";
		const elapsed = formatDuration(Date.now() - job.startedAt);
		this.ctx.ui.notify(`子 agent ${job.role} ${state}（${elapsed}）: ${job.task.slice(0, 40)}`, job.status === "done" ? "info" : "warning");
	}

	private ensureTicker(): void {
		if (this.ticker) return;
		this.ticker = setInterval(() => {
			if (this.running().length === 0) {
				if (this.ticker) clearInterval(this.ticker);
				this.ticker = undefined;
			}
			this.renderWidget();
		}, 2000);
	}

	private renderWidget(): void {
		try {
			if (!this.ctx?.hasUI) return;
			const running = this.running();
			if (running.length === 0) {
				this.ctx.ui.setWidget(WIDGET_KEY, undefined);
				return;
			}
			const lines = running.map(
				(job) => `${job.role}#${job.id} ${formatDuration(Date.now() - job.startedAt)} · ${job.task.slice(0, 40)}`,
			);
			this.ctx.ui.setWidget(WIDGET_KEY, lines);
		} catch {
			// UI 不可用时忽略
		}
	}
}

function describe(job: Job): string {
	return `${job.role}#${job.id} · ${job.status} · ${formatDuration(Date.now() - job.startedAt)} · ${job.task.slice(0, 60)}`;
}

export default function (pi: ExtensionAPI) {
	const manager = new SubagentManager(pi);

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description:
			"启动一个后台子 agent，立即返回任务 id，不阻塞主对话。适合独立调研、评审、并行任务；完成后用 subagent_result 取结果。简单改动不要用。",
		parameters: Type.Object({
			task: Type.String({ description: "交给子 agent 的任务描述" }),
			role: Type.Optional(
				Type.Union([Type.Literal("executor"), Type.Literal("planner"), Type.Literal("reviewer")], {
					description: "角色：executor 执行（默认）、planner 规划、reviewer 评审",
				}),
			),
			timeout_seconds: Type.Optional(Type.Number({ description: "超时秒数，默认 180", minimum: 10, maximum: 900 })),
			cwd: Type.Optional(
				Type.String({ description: "子 agent 的工作目录；配合 git worktree 可让主会话留在 dev、改动在独立目录进行" }),
			),
			persist_session: Type.Optional(
				Type.Boolean({ description: "是否落盘（默认 true）。设 false 则使用临时会话，不会出现在会话列表" }),
			),
			wait: Type.Optional(Type.Boolean({ description: "true 则等待完成并直接返回结果（默认 false，后台运行）" })),
		}),
		async execute(_toolCallId, params, _signal, onUpdate, ctx) {
			manager.bind(ctx);
			const job = manager.start({
				task: params.task,
				role: params.role,
				timeoutSeconds: params.timeout_seconds,
				cwd: params.cwd ?? ctx.cwd,
				persistSession: params.persist_session,
				parentSessionId: ctx.sessionManager?.getSessionId?.(),
			});

			if (params.wait) {
				onUpdate?.({ content: [{ type: "text", text: `${job.role}#${job.id} 运行中…` }], details: {} });
				await manager.wait(job.id);
				return {
					content: [
						{
							type: "text",
							text: job.status === "done" ? truncateOutput(job.output) : `子 agent ${job.status}：\n${truncateOutput(job.output)}`,
						},
					],
					details: { id: job.id, role: job.role, status: job.status, outputPath: job.outputPath },
					isError: job.status !== "done",
				};
			}

			return {
				content: [
					{
						type: "text",
						text: `已启动 ${job.role} 子 agent：${job.id}（后台运行${params.cwd ? `，目录 ${params.cwd}` : ""}）。\n用 subagent_status 查看进度，subagent_result 取结果，subagent_cancel 取消。`,
					},
				],
				details: { id: job.id, role: job.role, status: job.status },
			};
		},
	});

	pi.registerTool({
		name: "subagent_status",
		label: "Subagent Status",
		description: "查看后台子 agent 的状态；给 id 则只查这一个。",
		parameters: Type.Object({ id: Type.Optional(Type.String({ description: "子 agent id" })) }),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			manager.bind(ctx);
			const jobs = params.id ? manager.list().filter((job) => job.id === params.id) : manager.list();
			if (jobs.length === 0) return { content: [{ type: "text", text: "没有子 agent 记录" }], details: {} };
			return { content: [{ type: "text", text: jobs.map(describe).join("\n") }], details: {} };
		},
	});

	pi.registerTool({
		name: "subagent_result",
		label: "Subagent Result",
		description: "取回后台子 agent 的结果；仍在运行时提示等待。",
		parameters: Type.Object({ id: Type.String({ description: "子 agent id" }) }),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			manager.bind(ctx);
			const job = manager.list().find((entry) => entry.id === params.id);
			if (!job) return { content: [{ type: "text", text: `没有这个子 agent：${params.id}` }], details: {}, isError: true };
			if (job.status === "running") {
				return { content: [{ type: "text", text: `${job.role}#${job.id} 仍在运行（${formatDuration(Date.now() - job.startedAt)}）` }], details: {} };
			}
			return {
				content: [{ type: "text", text: truncateOutput(job.output) || "(无输出)" }],
				details: { id: job.id, status: job.status, outputPath: job.outputPath },
				isError: job.status === "failed",
			};
		},
	});

	pi.registerTool({
		name: "subagent_cancel",
		label: "Subagent Cancel",
		description: "取消一个正在运行的后台子 agent。",
		parameters: Type.Object({ id: Type.String({ description: "子 agent id" }) }),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			manager.bind(ctx);
			try {
				const job = manager.cancel(params.id);
				return { content: [{ type: "text", text: `已取消 ${job.role}#${job.id}` }], details: {} };
			} catch (error) {
				return {
					content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
					details: {},
					isError: true,
				};
			}
		},
	});

	pi.registerCommand("delegate", {
		description: "把任务派给后台子 agent（/delegate 任务描述），主会话保持可交互",
		handler: async (args: string, ctx) => {
			if (!args.trim()) {
				ctx.ui.notify("用法：/delegate <任务描述>", "info");
				return;
			}
			manager.bind(ctx);
			try {
				const job = manager.start({
					task: args,
					role: "executor",
					cwd: ctx.cwd,
					parentSessionId: ctx.sessionManager?.getSessionId?.(),
				});
				ctx.ui.notify(`已派给 executor#${job.id}，完成后会汇报`, "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});

	pi.registerCommand("review", {
		description: "派一个评审子 agent（/review 目标或要求）",
		handler: async (args: string, ctx) => {
			if (!args.trim()) {
				ctx.ui.notify("用法：/review <要评审的目标>", "info");
				return;
			}
			manager.bind(ctx);
			try {
				const job = manager.start({
					task: `评审 ${args}`,
					role: "reviewer",
					cwd: ctx.cwd,
					parentSessionId: ctx.sessionManager?.getSessionId?.(),
				});
				ctx.ui.notify(`已派给 reviewer#${job.id}，完成后会汇报`, "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});

	pi.registerCommand("subagents", {
		description: "列出后台子 agent",
		handler: async (_args, ctx) => {
			manager.bind(ctx);
			const jobs = manager.list();
			ctx.ui.notify(jobs.length === 0 ? "没有子 agent" : jobs.map(describe).join("\n"), "info");
		},
	});

	pi.on("session_shutdown", async () => {
		manager.dispose();
	});
}
