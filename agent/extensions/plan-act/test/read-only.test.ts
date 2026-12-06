import assert from "node:assert/strict";
import { test } from "node:test";
import { isReadOnlyCommand } from "../index.ts";

const allowed = [
	"ls -la",
	"cat package.json",
	"grep -rn foo src",
	"rg foo src",
	"find . -name '*.ts'",
	"git status",
	"git diff --staged",
	"git log --oneline -5",
	"git branch --show-current",
	"ls && cat README.md",
];

const blocked = [
	"rm -rf src",
	"find . -delete",
	"find . -exec rm {} \\;",
	"sort -o package.json package.json",
	"sort --output=out.txt in.txt",
	"git branch -D dev",
	"git remote add evil https://x",
	"git push",
	"ls $(rm -rf x)",
	"ls `rm -rf x`",
	"cat file > out",
	"cat file >> out",
	"ls\necho x",
	"rg --pre 'rm -rf' foo",
	"echo hi",
];

for (const command of allowed) {
	test(`放行: ${command}`, () => assert.equal(isReadOnlyCommand(command), true));
}

for (const command of blocked) {
	test(`拦截: ${JSON.stringify(command)}`, () => assert.equal(isReadOnlyCommand(command), false));
}
