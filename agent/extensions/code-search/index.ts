/**
 * code_search：用 ripgrep 在代码库里按文本搜索。
 *
 * 只返回 文件:行号:内容，不返回整文件；适合找符号、字符串、配置项。
 * 找不到或 rg 不可用时给明确提示，不抛异常打断任务。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MAX_LINES = 60;

export function buildArgs(query: string, glob?: string): string[] {
	const args = ["--line-number", "--no-heading", "--color", "never", "--max-count", "3"];
	if (glob) args.push("-g", glob);
	args.push(query);
	return args;
}

export function formatResults(stdout: string, limit = MAX_LINES): string {
	const lines = stdout.split("\n").filter((line) => line.trim());
	if (lines.length === 0) return "没有匹配";
	const shown = lines.slice(0, limit).join("\n");
	return lines.length > limit ? `${shown}\n…（共 ${lines.length} 行，已截断）` : shown;
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "code_search",
		label: "Code Search",
		description:
			"在代码库中按文本搜索，返回 文件:行号:内容。用于定位符号、字符串、配置项；不要用它通读文件，读文件用 read。",
		parameters: Type.Object({
			query: Type.String({ description: "要搜索的文本或正则" }),
			glob: Type.Optional(Type.String({ description: "限定文件，如 '*.ts' 或 'src/**'" })),
			limit: Type.Optional(Type.Number({ description: `最多返回行数，默认 ${MAX_LINES}`, minimum: 1, maximum: 200 })),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const limit = params.limit ?? MAX_LINES;
			const result = await pi.exec("rg", buildArgs(params.query, params.glob), {
				cwd: ctx.cwd,
				signal,
				timeout: 10_000,
			});

			if (result.code === 1 && !result.stdout.trim()) {
				return { content: [{ type: "text", text: `没有匹配：${params.query}` }], details: {} };
			}
			if (result.code !== 0 && !result.stdout.trim()) {
				return {
					content: [{ type: "text", text: `搜索失败：${result.stderr || `退出码 ${result.code}`}` }],
					details: {},
					isError: true,
				};
			}
			return { content: [{ type: "text", text: formatResults(result.stdout, limit) }], details: {} };
		},
	});
}
