# 个人编程 Agent（Pi + DeepSeek V4.1）

一个跑在你终端里的私人编程助手：**Pi 1.7.0** 做 Agent 框架（读写文件、执行命令、多轮任务循环），**DeepSeek-V4.1-Flash**（API 模型名 `deepseek-flash`）做大脑，1M 上下文、384K 最大输出、支持思考模式和图片输入。

整套东西自包含在 `~/work/personal-agent/` 里，不污染全局环境：Pi 装在 `node_modules/`，配置和会话放在 `agent/`。

## 现在到哪一步了

| 项 | 状态 |
| --- | --- |
| Pi 安装（1.7.0，本地依赖） | ✅ 已完成 |
| DeepSeek 模型接入（`deepseek-flash`） | ✅ 已识别，请求已打到 `api.deepseek.com` |
| 启动器 / 配置 / 人设 / 技能 | ✅ 已完成 |
| 文档体系（规则 / 技能 / references） | ✅ 已完成 |
| 真实对话跑通 | ⏳ 已填 key，待实跑验证 |

验证记录：用假 key 跑到 `401 Authentication Fails`，说明启动器、模型解析、请求链路都是通的。

## 30 秒开始

```bash
cd ~/work/personal-agent

# 1. 填 key（申请：https://platform.deepseek.com/api_keys）
cp .env.example .env
#   编辑 .env，把 sk-your-key-here 换成真实 key

# 2. 在你想让它干活的仓库里启动
cd ~/your-project && /Users/chengbowen/work/personal-agent/bin/pa
```

## 目录结构

```
personal-agent/
├── bin/pa                     # 启动器：读 .env → 校验 key → 用 deepseek-flash 起 Pi
├── agent/                     # Pi 的配置目录（等价于 ~/.pi/agent，但留在项目内）
│   ├── settings.json          # 默认模型、思考等级、工具集、压缩策略
│   ├── AGENTS.md              # 全局人设与工作准则（改这个就能调教它）
│   └── skills/                # 按需加载的技能（SKILL.md + references/）
│       ├── code-review/       # /skill:code-review 代码评审
│       ├── git-flow/          # /skill:git-flow 分支与发版流程
│       └── doc-maintenance/   # /skill:doc-maintenance 文档自维护
├── .env.example               # key 模板
└── node_modules/              # Pi 及其依赖
```

## 版本管理与分支

代码托管在 GitHub 私有仓库 [LavinCheng/personal-agent](https://github.com/LavinCheng/personal-agent)（`origin`，唯一远端）。

常驻分支只有两个：

- `master`：只接受 release / hotfix 合并，永远可直接发布。
- `dev`：只做集成与发布，只接受 `feature/*`、`fix/*`、`docs/*` 合并，不在 `dev` 上直接提交。

`feature/*`、`fix/*`、`docs/*`、`release/*`、`hotfix/*` 按需创建、合并后删除；测试与验证用 `.tmp/` 或 `/tmp` 的临时副本，不建分支。开发时从 `dev` 开分支，**达到预期并经你确认后**再 `--no-ff` 合回；`dev` 自身只产生合并提交。提交节奏：小功能完成就 commit，按功能/按天批量 push，工作分支不推远端。完整流程见 `agent/skills/git-flow/SKILL.md`，交互里用 `/skill:git-flow` 加载；硬性规则已写进 `agent/AGENTS.md`。

```bash
git clone git@github.com:LavinCheng/personal-agent.git
```

## Supervisor 模式

用户说"自己判断 / 我去忙"时，Agent 按 `supervisor` 技能自主推进：写工作日志、建 worktree、派子 agent、测试通过后合入 `dev`，只在里程碑和最终交付时确认。

每个项目建议常驻一个 supervisor 会话：

```bash
pa --name "supervisor · $(basename "$PWD")"
```

```bash
# 工作日志（本地，不进 git）
/worklog 完成 memory 的 /forget
# 切换会话并带上工作日志
/handoff
# 让模型自己重载扩展
# 工具：reload_now
```

| 工具 | 作用 |
| --- | --- |
| `worktree_create` / `worktree_list` / `worktree_remove` | 管理 `~/work/pa-worktrees` 下的分支目录 |
| `subagent`（cwd） | 在指定 worktree 里干活，主会话留在 `dev` |
| `session_restart` | 本轮结束后切新会话，带上工作日志 |
| `reload_now` | 本轮结束后重载扩展与资源 |
| `/audit [n]` | 查看最近的关键动作记录（reload、合并、handoff、子 agent 等） |
| `/sessions` 或 `Ctrl+S` | 会话列表（● 当前 · ↑ 父 · ↳ 子），选中后在新 iTerm2 窗口打开 |
| `/delegate <任务>` | 把任务派给后台 executor，主会话保持可交互 |
| `/review <目标>` | 派一个 reviewer 子 agent |

`master` 分支由护栏冻结：任何修改性 git 操作都会被拦。

## 评估回放

用历史会话做回放，对比改 prompt / 换模型前后的差异：

```bash
bin/pa-eval list                # 列出会话：轮数、费用、首条问题
bin/pa-eval show <id>           # 看某个会话的完整问题列表
bin/pa-eval replay <id> --run   # 重跑（默认只跑第一轮，要求工作区干净）
```

不加 `--run` 是 dry-run，只打印将重跑什么。输出写到 `.eval/`（已忽略）。

## 文档自维护

Agent 的文档分四层：`AGENTS.md`（常驻规则）、`skills/<名字>/SKILL.md`（流程）、`skills/<名字>/references/`（细节）、`README.md`（给人看的事实）。同一内容只写一处，其余用引用。

维护流程见 `agent/skills/doc-maintenance/SKILL.md`（`/skill:doc-maintenance`），硬性规则在 `agent/AGENTS.md`。

## 常用命令

```bash
pa                                  # 交互模式（TUI），最常用
pa -p "解释这个仓库的结构"            # 一次性问答，结果打到 stdout
pa -p "跑测试并修掉失败的用例"        # 让它自主多步执行
git diff | pa -p "review 这个改动"    # 管道输入
pa -c                               # 继续当前目录上一次会话
pa --list-models deepseek           # 看可用模型
```

交互模式里还有：`/model` 切模型、`/thinking` 调思考等级、`/resume` 挑历史会话、`/skill:code-review` 强制加载评审技能、`!命令` 直接执行 shell、`@文件` 引用文件。

### 记忆命令

```bash
/remember 项目统一用 pnpm     # 追加一条长期记忆（存 agent/memory.md）
/memory                      # 查看最近 1500 字
/forget pnpm                 # 删除包含关键词的条目（弹确认，自动备份）
/forget --all                # 清空所有条目
/forget pnpm --yes           # 跳过确认（非交互模式必须加）
```

记忆在每次请求前以 **system 消息**注入，只作为参考数据，不与你的当前输入争夺指令权。

## 调参与换模型

```bash
PA_THINKING=high pa                 # 思考等级：off/minimal/low/medium/high/xhigh/max
PA_MODEL=deepseek/deepseek-v4-pro pa # 换模型（V4-Pro 即将下线，一般不用）
```

默认 `deepseek-flash` + `medium`：日常改代码够用且便宜。复杂重构或疑难 bug 可以临时上 `high`。

默认模型的优先级（从高到低）：

1. 环境变量 `PA_MODEL` / `PA_THINKING`（可写进 `.env`）
2. `bin/pa` 内置默认值：`deepseek/deepseek-flash` + `medium`
3. `agent/settings.json` 的 `defaultModel` / `defaultThinkingLevel`——只在直接用 `pi` 启动（不经过 `bin/pa`）时生效

## 定制成"你的" Agent

| 想做的事 | 改哪里 |
| --- | --- |
| 改说话风格、加项目规矩 | `agent/AGENTS.md`（每次会话都加载） |
| 加一个专用流程（发布、迁移、写周报） | 新建 `agent/skills/<名字>/SKILL.md`，写 frontmatter `name` + `description` |
| 加 `/` 命令模板 | `agent/prompts/<名字>.md` |
| 接 MCP 工具（数据库、浏览器、内部系统） | `pa mcp add ...`，或写 `agent/mcp.json` |
| 换网关 / 用中转或本地模型 | 见下节 `models.json` |

### 接入 OpenAI 兼容端点（中转站、Ollama、vLLM）

新建 `agent/models.json`：

```json
{
  "$schema": "https://pi.dev/schemas/models.schema.json",
  "providers": {
    "relay": {
      "name": "我的中转",
      "baseUrl": "https://relay.example.com/v1",
      "api": "openai-completions",
      "apiKey": "$RELAY_API_KEY",
      "models": [{ "id": "deepseek-flash", "contextWindow": 1000000, "maxTokens": 384000 }]
    }
  }
}
```

然后用 `PA_MODEL=relay/deepseek-flash pa`。`apiKey` 支持 `$ENV_VAR` 和 `!命令`（如从钥匙串取），不用把明文写进文件。

## 常见问题

**`npm install` 报 EPERM / `~/.npm` 权限错误**
本项目安装时已把 npm 缓存放到 `./.npm-cache`。重装依赖用：
```bash
cd ~/work/personal-agent && npm install --cache ./.npm-cache --no-audit --no-fund
```

**`pi: command not found`**
正常现象——Pi 只装在项目内，没有全局安装。始终用 `bin/pa` 启动，或加个别名：
```bash
echo "alias pa='/Users/chengbowen/work/personal-agent/bin/pa'" >> ~/.zshrc
```

**想让配置回到全局 `~/.pi/agent`**
把 `bin/pa` 里的 `--agent-dir "$ROOT/agent"` 删掉即可（或改成 `PI_CODING_AGENT_DIR` 指向别处）。

**费用**
V4.1-Flash 按 token 计费，缓存命中的输入很便宜，off-peak 时段单价约为高峰的一半。省钱做法：`/thinking medium`、把大文件交给它前先 `grep` 缩小范围、长任务可以放到国内夜间跑。会话用量在 `/session` 里能看到。

**安全**
Pi 的工具以你的用户权限运行，不会每次询问。别在不可信目录里直接 `pa`；重要仓库先 `git commit` 或建分支，方便回滚。
