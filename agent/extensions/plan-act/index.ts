/**
 * Plan / Act 模式。
 *
 * Plan：只读。工具集收缩为 read/bash/grep/find/ls，bash 只允许只读命令，
 *       系统提示词要求输出编号计划（目标 / 涉及文件 / 验收标准）。
 * Act ：/act 确认后恢复原来的工具集，进入执行。
 *
 * 状态写进会话条目，resume 后恢复。
 */
import { CustomEditor, type ExtensionAPI, type ExtensionContext, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";

const ENTRY_TYPE = "plan-act";
const STATUS_KEY = "mode";
const PLAN_TOOLS = ["read", "bash", "grep", "find", "ls"];

const READ_ONLY =
	/^(?:ls|cat|head|tail|grep|rg|find|pwd|wc|sort|uniq|diff|file|stat|tree|git\s+(?:status|diff|log|show|rev-parse|ls-files))\b|^git\s+branch\s+--show-current\b/;

/** 即使命令名在白名单里，出现这些片段也一律拒绝。 */
const FORBIDDEN_PATTERNS: RegExp[] = [
	/\$\(/, // 命令替换
	/`/, // 反引号
	/[<>]/, // 重定向
	/\btee\b/,
	/(?:^|\s)-delete\b/,
	/(?:^|\s)-exec(?:dir)?\b/,
	/(?:^|\s)-ok\b/,
	/\bsort\b[^;&|\n]*\s(?:-o|--output)\b/,
	/\brg\b[^;&|\n]*--pre\b/,
];

const PLAN_INSTRUCTIONS = `当前处于规划模式（只读）：不要修改任何文件，不要执行有副作用的命令。

输出一份可验收的计划，格式：
1. <步骤> — 涉及 <文件> — 验收：<可验证的结果>
2. ...

最后列出：风险点、需要用户确认的取舍。计划完成后等待用户执行 /act。`;

/** Tab 该交给编辑器（补全）还是用来切模式。 */
export function shouldDelegateTab(text: string, autocompleteOpen: boolean): boolean {
	if (autocompleteOpen) return true;
	const currentLine = text.split("\n").pop() ?? "";
	const trimmed = currentLine.trimStart();
	if (trimmed.startsWith("/")) return true;
	return /@[^\s]*$/.test(currentLine);
}

export function isReadOnlyCommand(command: string): boolean {
	const segments = command.split(/[;&|\n]+/).map((s) => s.trim()).filter(Boolean);
	if (segments.length === 0) return false;
	return segments.every(
		(segment) => READ_ONLY.test(segment) && !FORBIDDEN_PATTERNS.some((pattern) => pattern.test(segment)),
	);
}

type Mode = "plan" | "act";

/** 只拦截 Tab：光标在斜杠命令或 @ 路径上下文时交还给编辑器做补全。 */
class PlanActEditor extends CustomEditor {
	private readonly toggle: () => void;

	constructor(
		tui: ConstructorParameters<typeof CustomEditor>[0],
		theme: ConstructorParameters<typeof CustomEditor>[1],
		keybindings: ConstructorParameters<typeof CustomEditor>[2],
		toggle: () => void,
	) {
		super(tui, theme, keybindings);
		this.toggle = toggle;
	}

	handleInput(data: string): void {
		const isTab = matchesKey(data, "tab");
		if (isTab && !shouldDelegateTab(this.getText(), this.isShowingAutocomplete())) {
			this.toggle();
			return;
		}
		super.handleInput(data);
	}
}

export default function (pi: ExtensionAPI) {
	let mode: Mode = "act";
	let savedTools: string[] | undefined;

	function applyTools(): void {
		if (mode === "plan") {
			if (!savedTools) savedTools = pi.getActiveTools();
			pi.setActiveTools(PLAN_TOOLS);
			return;
		}
		if (savedTools) {
			pi.setActiveTools(savedTools);
			savedTools = undefined;
		}
	}

	/** 页脚常驻模式标识：PLAN 黄色空心点、ACT 绿色实心点，加粗显示。 */
	function render(ctx: ExtensionContext): void {
		if (!ctx.hasUI) return;
		const label = mode === "plan" ? "◐ PLAN" : "● ACT";
		const color = mode === "plan" ? "warning" : "success";
		const theme = ctx.ui.theme;
		ctx.ui.setStatus(STATUS_KEY, theme.bold(theme.fg(color, label)));
	}

	function setMode(next: Mode, ctx: ExtensionContext): void {
		if (mode === next) return;
		mode = next;
		pi.appendEntry(ENTRY_TYPE, { mode });
		applyTools();
		render(ctx);
	}

	pi.registerCommand("plan", {
		description: "进入/退出只读规划模式",
		handler: async (_args: string, ctx: ExtensionContext) => {
			setMode(mode === "plan" ? "act" : "plan", ctx);
			ctx.ui.notify(mode === "plan" ? "已进入规划模式（只读）" : "已退出规划模式", "info");
		},
	});

	pi.registerCommand("act", {
		description: "批准计划，恢复写权限并进入执行",
		handler: async (_args: string, ctx: ExtensionContext) => {
			if (mode !== "plan") {
				ctx.ui.notify("当前不在规划模式，直接执行即可", "info");
				return;
			}
			const approved = ctx.hasUI ? await ctx.ui.confirm("执行计划？", "将恢复写权限并开始执行。") : true;
			if (!approved) return;
			setMode("act", ctx);
			ctx.ui.notify("已进入执行模式", "info");
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		const toggle = () => {
			setMode(mode === "plan" ? "act" : "plan", ctx);
			ctx.ui.notify(mode === "plan" ? "规划模式（只读）" : "执行模式", "info");
		};
		ctx.ui.setEditorComponent((tui, theme, keybindings) => new PlanActEditor(tui, theme, keybindings, toggle));

		const entries = ctx.sessionManager.getEntries();
		for (let i = entries.length - 1; i >= 0; i--) {
			const entry = entries[i];
			if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
				mode = (entry.data as { mode?: Mode } | undefined)?.mode ?? "act";
				break;
			}
		}
		applyTools();
		render(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		ctx.ui.setEditorComponent(undefined);
	});

	pi.on("before_agent_start", async (event) => {
		if (mode !== "plan") return;
		event.systemPromptOptions.sections.plan_mode = PLAN_INSTRUCTIONS;
	});

	pi.on("tool_call", async (event) => {
		if (mode !== "plan") return;
		if (isToolCallEventType("bash", event) && !isReadOnlyCommand(event.input.command)) {
			return { block: true, reason: "规划模式只允许只读命令。不要换写法重试，立即向用户说明并等待 /act" };
		}
		if (isToolCallEventType("write", event) || isToolCallEventType("edit", event)) {
			return { block: true, reason: "规划模式不允许修改文件。不要换写法重试，立即向用户说明并等待 /act" };
		}
	});
}
