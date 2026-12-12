## 变更效果

<!-- 用 1–2 句话说明最终产品/工程结果及关联 Issue（如 Closes #123），不逐文件复述代码实现 -->

## 验收证据

<!-- 写明实际运行的验证命令与结果（Tier A：`npm run check` + 定点测试；Tier B：`npm run verify`），并按改动类型附人类可直接核对的结构化证据（详见 docs/verification-workflow.md）：
- UI / 样式（涉 UI 必附）：运行 npm run verify:evidence -- --screenshots-only --routes <slugs>（或等价双视口采集），逐张视觉巡检后经 gh gist create 上传并以 <img> 嵌入（禁提交 test-results/）
- 状态机 / 生命周期：Mermaid stateDiagram-v2 + 关键转移真值表（含禁止转移/幂等/并发冲突）+ stateful-model / check-invariants 摘要
- 权限 / 鉴权：action-permission-matrix 变更表（动作 × 角色 × 归档策略）+ 负例结果
- 只读 API / MCP：Before/After 脱敏响应示例 + OpenAPI 契约校验
- 查询 / 性能：query-budgets 查询条数前后对比
- CLI / 迁移 / 运维脚本：Before/After 终端输出与关键退出码表 -->

## 提交前自查

- [ ] 已在特性分支按逻辑整理干净 Commit（无 WIP / 临时调试提交）
- [ ] 已同步 `origin/main` 且无合并冲突
- [ ] 已按改动风险等级跑通对应门禁，未提交 `test-results/` 临时产物
- [ ] 涉 UI / 样式 / 页面布局改动（`src/ui/`、`src/components/ui/`、`src/app/**/page.tsx`）已完成 `1280×800` 与 `1920×1080` 双桌面视口截图及逐张视觉巡检，并通过 Gist 嵌入上方验收证据（纯后端/文档改动请注明 N/A）
