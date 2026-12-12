# 工作项排期实施计划

按[排期设计](../specs/2026-12-12-item-schedule-design.md)在当前工作树内执行。沿用 React、Calendar 和 Popover，不改服务端或表单字段名。

## 共享日历与两个入口

- [x] 在 tests/e2e/p3-phase-a.spec.ts 覆盖自动切换、收起、同日、单边保留与清除，确认旧界面缺少共享日历。
- [x] 在 src/ui/date/schedule-picker.tsx 实现共享选择器，接入 workspace/create-item-dialog.tsx 和 item-detail/item-detail-editor.tsx。
- [x] 在 tests/unit/p8-required-ui.test.ts 检查真实必填输入。核对快捷日期、倒序输入、详情回填、跨月与外部关闭。
- [x] 运行 npm run check 和定点 E2E，巡检 1280×800 与 1920×1080。
