#!/usr/bin/env bash
# 文档审计：行数预算、frontmatter、引用完整性、重复行。
# 用法：在仓库根目录或任意位置运行 agent/skills/doc-maintenance/scripts/doc-audit.sh
set -euo pipefail

AGENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ROOT="$(cd "$AGENT_DIR/.." && pwd)"
AGENTS_MD="$AGENT_DIR/AGENTS.md"
MAX_AGENTS=60
MAX_SKILL=150

errors=0
warnings=0

err() { printf 'ERROR  %s\n' "$*"; errors=$((errors + 1)); }
warn() { printf 'WARN   %s\n' "$*"; warnings=$((warnings + 1)); }

lines() { wc -l < "$1" | tr -d ' '; }

# 1. 行数预算
if [ -f "$AGENTS_MD" ]; then
  n=$(lines "$AGENTS_MD")
  if [ "$n" -gt "$MAX_AGENTS" ]; then
    err "AGENTS.md 共 $n 行，超过预算 $MAX_AGENTS"
  else
    printf 'OK     AGENTS.md %s/%s 行\n' "$n" "$MAX_AGENTS"
  fi
else
  err "缺少 $AGENTS_MD"
fi

# 2. 每个技能：frontmatter、name、description、行数、引用
shopt -s nullglob
for dir in "$AGENT_DIR"/skills/*/; do
  name=$(basename "$dir")
  skill="$dir/SKILL.md"
  [ -f "$skill" ] || { err "$name: 缺少 SKILL.md"; continue; }

  n=$(lines "$skill")
  if [ "$n" -gt "$MAX_SKILL" ]; then
    err "$name/SKILL.md 共 $n 行，超过预算 $MAX_SKILL"
  else
    printf 'OK     %s/SKILL.md %s/%s 行\n' "$name" "$n" "$MAX_SKILL"
  fi

  head -1 "$skill" | grep -qx -- '---' || err "$name: SKILL.md 缺少 frontmatter"
  declared=$(sed -n '2,10s/^name:[[:space:]]*//p' "$skill" | head -1 | tr -d '\r')
  [ "$declared" = "$name" ] || err "$name: frontmatter name='$declared' 与目录名不符"

  desc=$(sed -n '2,10s/^description:[[:space:]]*//p' "$skill" | head -1 | tr -d '\r')
  [ -n "$desc" ] || err "$name: frontmatter description 为空"

  while IFS= read -r ref; do
    [ -f "$dir/$ref" ] || err "$name: 引用的 $ref 不存在"
  done < <(grep -oE 'references/[A-Za-z0-9._/-]+\.md' "$skill" | sort -u)
done

# 3. 重复行（≥20 字符，出现在 2 个以上文档）
docs=("$AGENTS_MD" "$ROOT/README.md" "$AGENT_DIR"/skills/*/SKILL.md "$AGENT_DIR"/skills/*/references/*.md)
dups=$(awk 'length($0) >= 20 { print }' "${docs[@]}" 2>/dev/null \
  | sort | uniq -d | head -10)
if [ -n "$dups" ]; then
  while IFS= read -r line; do
    warn "重复内容（考虑合并或改为引用）：${line:0:80}"
  done <<< "$dups"
fi

printf '\n结论：%s 个错误，%s 个警告\n' "$errors" "$warnings"
[ "$errors" -eq 0 ]
