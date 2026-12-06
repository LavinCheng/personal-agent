/**
 * 用量统计：/cost 汇总本次会话的 token 和费用。
 *
 * 数据来自会话分支里的 assistant 消息、压缩摘要和额外 usage 条目；
 * 只统计当前分支，不把已放弃的分支算进去。
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type Entry = {
	type: string;
	message?: { role?: string; usage?: UsageLike };
	usage?: UsageLike;
};

type UsageLike = {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	cost?: { total?: number };
};

export type Totals = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	turns: number;
};

export function sumUsage(entries: Entry[]): Totals {
	const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 };
	const add = (usage: UsageLike | undefined) => {
		if (!usage) return;
		totals.input += usage.input ?? 0;
		totals.output += usage.output ?? 0;
		totals.cacheRead += usage.cacheRead ?? 0;
		totals.cacheWrite += usage.cacheWrite ?? 0;
		totals.cost += usage.cost?.total ?? 0;
	};

	for (const entry of entries) {
		if (entry.type === "message" && entry.message?.role === "assistant") {
			add(entry.message.usage);
			totals.turns += 1;
		} else if (entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary") {
			add(entry.usage);
		}
	}
	return totals;
}

export function formatTokens(value: number): string {
	if (value < 1000) return String(value);
	if (value < 1_000_000) return `${(value / 1000).toFixed(1)}k`;
	return `${(value / 1_000_000).toFixed(1)}M`;
}

export function formatCost(value: number): string {
	if (value === 0) return "$0";
	if (value < 0.01) return `$${value.toFixed(4)}`;
	return `$${value.toFixed(2)}`;
}

export function formatReport(totals: Totals, contextTokens?: number, contextWindow?: number): string {
	const parts = [
		`↑${formatTokens(totals.input)}`,
		`↓${formatTokens(totals.output)}`,
		`缓存读 ${formatTokens(totals.cacheRead)}`,
		`费用 ${formatCost(totals.cost)}`,
		`${totals.turns} 轮`,
	];
	if (contextTokens !== undefined && contextWindow) {
		parts.push(`上下文 ${formatTokens(contextTokens)}/${formatTokens(contextWindow)}`);
	}
	return parts.join(" · ");
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("cost", {
		description: "查看本次会话的 token 与费用",
		handler: async (_args: string, ctx: ExtensionContext) => {
			const entries = ctx.sessionManager.getBranch() as Entry[];
			const totals = sumUsage(entries);
			const usage = ctx.getContextUsage();
			ctx.ui.notify(formatReport(totals, usage?.tokens, ctx.model?.contextWindow), "info");
		},
	});
}
