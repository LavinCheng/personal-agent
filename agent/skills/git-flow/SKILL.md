---
name: git-flow
description: 本项目的 GitFlow 分支流程：feature 从 dev 出、release 合回 master 与 dev、hotfix 从 master 出。当用户要开分支、合并、发版、打 tag、处理冲突或问"该在哪个分支改"时使用。
---

# GitFlow 分支流程

## 分支模型

```
master   ●──────────────●─────────●    只接受 release / hotfix 合并，永远可直接发布
          \            / \       /
release    \     ●────●   \     /      从 dev 出，只改版本号/修 bug，不加功能
            \   /          \   /
dev          ●─●────────────●─●         日常集成，feature 合回这里
              \            /
feature        ●──●──●─────●           从 dev 出，一个功能一条，用完即删
```

- 常驻分支只有 `master` 和 `dev`。
- `feature/*`、`release/*`、`hotfix/*` 按需创建，合并后删除。
- 所有合并用 `--no-ff`，保留分支痕迹。

## 开工前

```bash
git status                 # 工作区必须干净
git switch dev
git pull
```

## 提交与推送节奏

commit 和 push 是两件事，不要绑定：

- **commit**：按“一个可独立回滚的改动”切。做完一个小功能、修完一个 bug 就提交，不要攒成巨型 commit——否则回滚和 `git revert` 都会很痛苦。
- **push**：不随 commit 走，在节点上批量推：
  1. 一个 feature 合回 `dev` 之后；
  2. 一天工作结束；
  3. 开始高风险改动（批量重命名、删文件、改配置）之前；
  4. 换机器或需要备份之前。
- `feature/*` 只在本地存在，不推远端，合并后直接删。
- push 前四件事：`git status` 干净、相关测试跑过、`git log origin/dev..dev` 确认将推的提交、`git diff origin/dev..dev --stat` 看改动范围。
- 硬上限：**未推送的提交不超过一天工作量**。连续多天不 push 时，每天至少扫一眼 `git log --oneline -10`，防止攒出一堆说不清的提交。

## 功能开发

```bash
git switch -c feature/<kebab-case-名字> dev
# ... 改代码，小步提交 ...
git switch dev
git pull
git merge --no-ff feature/<名字>
# 不急着 push，等到上面的批量节点再推
git branch -d feature/<名字>
```

功能分支存在期间，定期 `git switch feature/x && git rebase dev`（未推送时）或 `git merge dev`（已推送时）保持同步。

## 发版

```bash
git switch dev && git pull
git switch -c release/<版本> dev
# 只做：改版本号、更新 changelog、修 bug。禁止加新功能。
git switch master && git pull
git merge --no-ff release/<版本>
git tag -a v<版本> -m "v<版本>"
git push && git push --tags
git switch dev
git merge --no-ff release/<版本>      # 把 release 上的修复带回 dev
git push
git branch -d release/<版本>
```

## 紧急修复

```bash
git switch -c hotfix/<名字> master
# ... 修复、提交 ...
git switch master && git merge --no-ff hotfix/<名字>
git tag -a v<版本> -m "v<版本>" && git push && git push --tags
git switch dev && git merge --no-ff hotfix/<名字> && git push
git branch -d hotfix/<名字>
```

## 提交前检查

1. `git status`：没有意外文件；`.env`、`auth.json`、`sessions/`、`node_modules/` 不得进暂存区。
2. `git diff --staged`：确认只包含本次改动。
3. 分支对不对：功能改动在 `feature/*` 或 `dev`，绝不在 `master`。
4. 提交信息：`type(scope): 中文摘要`。

## 常见坑

| 现象 | 处理 |
| --- | --- |
| 在 `master` 上直接改了代码 | `git stash` → 切到 `dev` 建 feature → `git stash pop` |
| 忘了把 release 合回 `dev` | 立刻补：`git switch dev && git merge --no-ff release/x` |
| 合并后想撤销 | 未推送用 `git reset --hard ORIG_HEAD`；已推送用 `git revert -m 1 <merge-commit>` |
| 冲突 | 解决后 `git add` + `git commit`（不要 `--amend` 已推送的提交） |
| 误删分支 | `git reflog` 找到提交后 `git branch <名字> <sha>` |

## 硬性约束

- 不 `git push --force` 到 `master` 或 `dev`。
- 不改写已推送的历史。
- 发版前确认 `master` 的 CI/测试通过；没有 CI 就本地跑一遍构建和测试。
