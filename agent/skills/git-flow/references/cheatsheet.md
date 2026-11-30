# Git 速查与故障处理

适用：遇到合并冲突、误操作、或需要回忆具体命令时。流程见 `../SKILL.md`。

## 查看

```bash
git log --graph --oneline --all --decorate   # 分支全貌
git log origin/dev..dev --oneline            # 还没 push 的提交
git diff --staged --stat                     # 暂存区范围
git branch -vv                               # 本地分支与上游追踪
```

## 常见坑

| 现象 | 处理 |
| --- | --- |
| 在 `master` 上直接改了代码 | `git stash` → 切到 `dev` 建 feature → `git stash pop` |
| 忘了把 release 合回 `dev` | 立刻补：`git switch dev && git merge --no-ff release/x` |
| 合并后想撤销 | 未推送用 `git reset --hard ORIG_HEAD`；已推送用 `git revert -m 1 <merge-commit>` |
| 冲突 | 解决后 `git add` + `git commit`，不要 `--amend` 已推送的提交 |
| 误删分支 | `git reflog` 找到提交后 `git branch <名字> <sha>` |
| 提交信息写错 | 未推送 `git commit --amend`；已推送不重写，接受它 |
| 提交到错误分支 | 未推送：`git switch 正确分支 && git cherry-pick <sha>`，再在原分支 `git reset --hard HEAD~1` |

## 合并前自检

```bash
git status                 # 工作区干净
git log --oneline dev..HEAD  # 这个分支带来了什么
git diff dev...HEAD --stat   # 改动范围
```

## 回滚粒度

- 单个提交：`git revert <sha>`
- 整个 feature：`git revert -m 1 <merge-sha>`
- 本地未推送：`git reset --hard <目标>`（执行前确认没有要保留的改动）
