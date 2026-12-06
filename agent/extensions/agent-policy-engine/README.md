# agent-policy-engine

Pi 的 Agent 策略引擎：在工具执行**之前**判断一次调用是否允许，不允许就返回拒绝理由。

和"写在提示词里的规矩"不同，策略是代码，不依赖模型自觉。

## 结构

```
agent/extensions/agent-policy-engine/
├── index.ts          # Pi 扩展入口：接 tool_call 事件
├── engine.ts         # 分发：工具名 → 对应策略
├── policies/
│   ├── bash.ts       # 命令策略
│   └── paths.ts      # 写入路径策略
└── test/
    └── engine.test.ts  # 41 个用例
```

## 策略

**命令（bash）**

| 拦截 | 示例 |
| --- | --- |
| 递归删除根/家目录 | `rm -rf /`、`rm -rf ~`、`rm -rf .`、`rm -rf *` |
| 递归删除项目外路径 | `rm -rf /tmp/x`、`rm -rf ..` |
| 提权 | `sudo` |
| 改写历史 | `git push --force`、`--force-with-lease`、`reset --hard`、`clean -fd` |
| 系统级 | `chmod 777`、`mkfs`、`shred`、`dd if=`、`shutdown`、`reboot` |
| 供应链 | `curl ... \| sh` |
| 覆盖密钥 | `> .env`、`tee .env` |

项目内的递归删除放行：`rm -rf node_modules`、`rm -rf ./dist`、`rm -rf .tmp/cache`。

**写入（write / edit）**

- 受保护目录：`.git/`、`node_modules/`、`.ssh/`、`sessions/`
- 受保护文件：`.env*`、`auth.json`、`trust.json`、`models-store.json`
- 项目外路径一律拒绝，临时目录（`/tmp`、系统 tmp）除外

## 接入 Pi

放在 `agent/extensions/` 下即可自动发现，无需改配置。改完代码在 TUI 里 `/reload` 生效。

验证是否加载：`bin/pa` 启动后让它执行 `rm -rf /tmp/x`，应被拦截。

## 测试

```bash
cd agent/extensions/agent-policy-engine && npm test
```

不需要 `npm install`：测试只依赖 `node:test`，用 Node 内置的类型擦除直接跑 `.ts`。

## 加一条策略

1. 在 `policies/` 对应文件里加规则（命令加进 `BASH_RULES`，路径加进保护集合）
2. 在 `test/engine.test.ts` 加一个"拦截"和一个"放行"用例
3. `npm test`

## 已知边界

- 只能做静态文本判断：`sh -c "..."`、`python -c`、`node -e`、base64 解码都能绕过
- 只覆盖内置 `bash` / `write` / `edit`，MCP 和第三方工具未覆盖
- 拦截理由是给模型看的，文案要写清"为什么"，否则模型会反复重试
