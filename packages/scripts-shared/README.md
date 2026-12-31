# @publira/scripts-shared

The modules several of the packages under [`scripts/`](../../scripts/README.md) import. The scripts import them by their relative path, `../../packages/scripts-shared/src/<module>.ts`, because some of them run where no dependency is installed; [`scripts/README.md`](../../scripts/README.md#working-rules) states the rule.

- `half-width-parentheses.ts`: finds the half-width parentheses in Japanese copy that no space sets off from the text around them
- `json-value.ts`: the types of a parsed JSON value, and the guards that narrow one
- `workflow-command.ts`: writes a GitHub Actions annotation
