# Palbreed JSON v1

只把本文件用于核对 `palbreed path ... --json` 的当前公开协议。stdout 始终是一个 JSON 文档；成功和失败都包含 `schemaVersion: 1`。

## 成功结果

顶层字段：

- `schemaVersion`: 当前固定为数字 `1`。
- `ok`: 成功时为 `true`。
- `gameVersion`, `dataVersion`: 结果所用的游戏与数据版本。
- `provenance`: 数据来源类别数组。
- `dataSource`: `bundled` 或 `local`。
- `from`, `to`: 已解析的 Pal；各含稳定 `id` 与 `names.zhCN`、`names.enUS`。
- `shortestGenerations`: 最短代数。
- `totalRoutes`: 所有最短 carrier 路线的精确十进制字符串，不是 JSON 数字。
- `returnedRoutes`: 本次返回的路线数。
- `truncated`: 是否还有未返回的最短路线。
- `routes`: 已排序路线数组。
- `warnings`: 数据回退或陈旧等警告字符串数组。

每个 route：

- `carrierPath`: 唯一标识路线的稳定 Pal ID 序列。
- `score`: 排序分量，含 `nonPreferredPartners`、`genderRestrictions`、`legendaryPartners`、`difficulty`。
- `steps`: 按执行顺序排列的配种步骤。

每个 step：

- `carrier`: 当前载体 Pal，含 `id` 和 `names`。
- `child`: 本步生成的 Pal，含 `id` 和 `names`。
- `recommendedPartner`: 排序后推荐的辅助方。
- `partnerOptions`: 能生成同一 `child` 的全部合法辅助方；它们不产生新的 carrier 路线。

每个 partner 含 `id` 和 `names`。特殊配方需要性别时才会额外出现 `carrierGender`、`partnerGender`，值为 `male` 或 `female`；字段缺失表示 CLI 没有给出性别限制，不能自行补充。

来自 bundled snapshot 的真实命令 `palbreed path PinkCat Anubis --limit 1 --json` 会返回 `shortestGenerations: 3`、`totalRoutes: "177"`、`returnedRoutes: 1`、`truncated: true`。完整对象还包含上述版本、来源、路线、步骤与警告字段；示例数值由契约测试直接运行同一 fixture 校验。

## 错误结果

失败结构固定为：

```json
{
  "schemaVersion": 1,
  "ok": false,
  "error": {
    "code": "AMBIGUOUS_PAL_NAME",
    "message": "ambiguous",
    "details": {"candidates": []}
  }
}
```

示例来自 `tests/output/json.test.ts` fixture。`error.details` 随错误类型变化，但始终可 JSON 序列化。稳定错误码：

- `INVALID_ARGUMENT`: 参数或命令格式无效。
- `UNKNOWN_PAL_NAME`: 名称、别名或 ID 无法解析；详情含 `input` 和最多 3 个 `suggestions`。每个建议的公开结构严格为 {`id`, `zhCN`, `enUS`}；没有相关候选时 `suggestions` 为 `[]`。建议只用于请用户确认，CLI 不会自动改名或重试。
- `AMBIGUOUS_PAL_NAME`: 名称对应多个 Pal；详情含 `input` 和 `candidates`。
- `NO_ROUTE_WITH_CONSTRAINTS`: 当前硬过滤下无路线；详情含 `fromId`、`toId`、`constraints.excludedPartnerIds` 与 `constraints.excludedTags`。
- `DATA_UNAVAILABLE`: 没有可用快照。
- `DATA_INCOMPATIBLE`: 快照损坏或版本不兼容。
- `UPDATE_FAILED`: 显式数据更新下载、校验或替换失败。
- `INTERNAL_ERROR`: 未预期的内部错误；默认不泄露堆栈。

## 退出码

JSON 可解析不代表退出码为零。

| 退出码 | 含义 | 对应错误码 |
|---:|---|---|
| 0 | 查询、状态或更新成功 | 无 |
| 1 | 未预期内部错误 | `INTERNAL_ERROR` |
| 2 | 参数或名称错误 | `INVALID_ARGUMENT`, `UNKNOWN_PAL_NAME`, `AMBIGUOUS_PAL_NAME` |
| 3 | 当前硬条件下无路线 | `NO_ROUTE_WITH_CONSTRAINTS` |
| 4 | 数据缺失、损坏或不兼容 | `DATA_UNAVAILABLE`, `DATA_INCOMPATIBLE` |
| 5 | 数据更新失败 | `UPDATE_FAILED` |

`palbreed data status --json` 成功时返回 `{schemaVersion, ok, data}`，其中 `data` 含 `source`、`path`、`schemaVersion`、`gameVersion`、`dataVersion`、`generatedAt`、`warnings`。`palbreed data update --json` 成功时的 `data` 含 `fromVersion`、`toVersion`、`changed`。
