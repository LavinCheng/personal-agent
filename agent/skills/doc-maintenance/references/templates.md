# 文档模板与审计规则

## AGENTS.md 条目

一条规则一行，动词开头，可验证：

```markdown
- **<主题>**：<做什么>；<什么情况下例外>。详见 `<相对路径>`。
```

不要写"尽量"、"注意"这类不可执行的话。

## SKILL.md frontmatter

```markdown
---
name: <目录同名，小写连字符>
description: <做什么>。当<触发场景 1>、<触发场景 2>时使用。
---
```

`description` ≤ 1024 字符，必须同时包含能力与触发条件。

## references/ 文件头

```markdown
# <主题>

适用：<什么情况下读这个文件>。来源：<对应 SKILL.md 或外部规范>。
```

## README 段落

```markdown
## <主题>

<一句话结论>。<必要的命令或路径>。详细规则见 `<agent 内路径>`。
```

## 审计规则（doc-audit.sh）

| 检查 | 级别 | 处理 |
| --- | --- | --- |
| `AGENTS.md` > 60 行 | 错误 | 下沉或删旧内容 |
| `SKILL.md` > 150 行 | 错误 | 下沉到 `references/` |
| frontmatter 缺失或 `name` 与目录不符 | 错误 | 修正 |
| `description` 为空 | 错误 | 补触发场景 |
| SKILL.md 引用的 `references/*` 不存在 | 错误 | 建文件或改引用 |
| 同一行（≥20 字符）出现在 2 个以上文档 | 警告 | 合并或改引用 |
