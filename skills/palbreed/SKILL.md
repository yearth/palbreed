---
name: palbreed
description: Use the offline palbreed CLI to answer how Pal A can breed into Pal Z, including questions about transferring a passive trait, shortest or additional breeding routes, and restrictions or preferences for auxiliary partners. 当用户询问“帕鲁 A 怎么配到帕鲁 Z”、词条转移路线、最短或更多配种路线、限制或优先某些辅助方时使用。
---

# Palbreed

把自然语言约束转换为确定的 CLI 参数，并且只解释 CLI 返回的 JSON。不要在 Skill 内计算配种结果。

## 工作流

1. 从用户话语提取 `from`、`to`、`limit` 和软硬条件。缺少起点或目标时，一次只询问一个必要信息。
2. 默认使用 `limit` 1；用户要求“更多”“多给几条”时提高 `limit`，但最多为 10。
3. `--prefer X` 只用于用户明确表示已有或库存中的辅助配种方 X（例如“有 X”“优先用 X”）。这是软排序，只能重排同代数路线；`--prefer` 不接受起点 Pal 或词条名。
4. 把“没有 X”“不能用 X”映射为 `--exclude X`。这是仅针对辅助配种方的硬过滤。
5. 把“尽量不要传奇”映射为 `--avoid-legendary`。这是软排序。
6. 把“绝对不要传奇”映射为 `--exclude-tag legendary`。这是仅针对辅助配种方的硬过滤。
7. 执行 `palbreed path <from> <to> --json`，附加已确定的 `--limit`、`--prefer`、`--exclude`、`--avoid-legendary` 或 `--exclude-tag legendary` 参数。每次调用都传入当前对话的全部条件，不保存用户库存。
8. 解析 stdout 中唯一的 JSON 文档；仅接受 `schemaVersion` 为 `1`，并检查 `ok`。不支持的版本应停止解释并报告不兼容。
9. 成功时先解释 `routes[0]`；仅在用户要求更多路线时，再按返回顺序解释其余路线。
10. 只引用 JSON 中出现的 Pal、路线、性别、版本、警告和计数。区分上一步生成的 `carrier` 与玩家需要提供的 `recommendedPartner`；用 `partnerOptions` 说明同一步的可替代辅助方。

需要字段、退出码或错误详情时，读取 [JSON v1 速查](references/json.md)。

## 解释结果

- 先说明 `shortestGenerations`、`totalRoutes`、`returnedRoutes` 和 `truncated`。`totalRoutes` 是精确的字符串计数。
- 按 `steps` 顺序写成“carrier + recommendedPartner -> child”。不要把同一步的 `partnerOptions` 当成不同 carrier 路线。
- 仅当字段存在时展示 `carrierGender` 和 `partnerGender`；第一步有性别要求时优先提醒。
- 说明 `gameVersion`、`dataVersion`、`dataSource` 和非空 `warnings`。
- 不得计算或推导普通配种公式。不得补齐 CLI 未返回的路线、Pal、性别或版本，也不得替 CLI 自动放宽硬条件。

## 处理失败

- `AMBIGUOUS_PAL_NAME`：展示 `error.details.candidates`，让用户明确选择一个候选；不要猜测。
- `UNKNOWN_PAL_NAME`：`error.details.suggestions` 非空时，展示候选并请用户确认其中一个；绝不自动选择或重试。`suggestions` 为空时，请用户提供准确名称或稳定 ID。名称解析会停在第一个无效参数，因此一次只确认一个名称。
- `NO_ROUTE_WITH_CONSTRAINTS`：展示 `error.details.constraints` 中已经生效的硬条件，一次只询问一个条件是否可以放宽；用户确认前不要重试宽松条件。
- `DATA_UNAVAILABLE`、`DATA_INCOMPATIBLE` 或 `UPDATE_FAILED`：建议先运行 `palbreed data status` 查看离线快照；仅在用户明确要求更新时运行 `palbreed data update`。
- `INVALID_ARGUMENT`：修正参数后再调用，不要改写用户的硬条件。
- `INTERNAL_ERROR` 或未知结构：停止推断，报告 CLI 错误。命令不存在时，说明需要先安装可执行的 `palbreed` npm CLI。

即使 CLI 以非零状态退出，也要先解析 `--json` 输出中的结构化错误；不要把退出状态当成无 JSON。
