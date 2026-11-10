/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义完整字段模型卡片的 21 个中英文案键，与 src/contract.ts 的 CardCopy 一一对应；
 *             所有未核实字段均显式写「待核实／Pending verification」，不把规划中能力写成已实现。
 */
import type { CardCopy } from "./contract";

export const zh: CardCopy = {
  navLabel: "DuMate",
  title: "DuMate 模型管理",
  subtitle: "本机 DuMate 上游目录 · 完整字段 · 显式保存",
  refresh: "刷新目录",
  save: "保存",
  discard: "放弃修改",
  saved: "已保存",
  dirty: "有未保存修改",
  clean: "无修改",
  empty: "尚未读取到模型目录，请点击「刷新目录」。",
  columnEnable: "启用",
  columnId: "模型 ID",
  columnName: "名称",
  columnCredits: "积分倍率",
  columnReasoning: "推理档位",
  columnMultimodal: "多模态",
  columnLimits: "上下文 / 输出上限",
  pending: "待核实",
  verified: "已核实",
  cli: "CLI",
  error: "读取失败",
};

export const en: CardCopy = {
  navLabel: "DuMate",
  title: "DuMate model management",
  subtitle: "Local DuMate upstream catalog · full fields · explicit save",
  refresh: "Refresh catalog",
  save: "Save",
  discard: "Discard changes",
  saved: "Saved",
  dirty: "Unsaved changes",
  clean: "No changes",
  empty: "No model catalog loaded. Click \"Refresh catalog\".",
  columnEnable: "Enable",
  columnId: "Model ID",
  columnName: "Name",
  columnCredits: "Credits ×",
  columnReasoning: "Reasoning tiers",
  columnMultimodal: "Multimodal",
  columnLimits: "Context / max output",
  pending: "Pending verification",
  verified: "Verified",
  cli: "CLI",
  error: "Load failed",
};
