/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义精简模型卡片与本地 DSH 上下文预算的 19 个中英文案键，与 src/contract.ts 的 CardCopy 一一对应；
 *             去掉 reasoning / 多模态 / 输出上限三列旧文案，新增预算、固定档与「宿主路由尚未挂载」重试提示；
 *             未核实字段不写成已实现。
 */
import type { CardCopy } from "./contract";

export const zh: CardCopy = {
  navLabel: "DuMate",
  title: "DuMate 模型管理",
  subtitle: "本机 DuMate 上游目录 · 本地 DSH 上下文预算 · 显式保存",
  refresh: "刷新目录",
  save: "保存",
  discard: "放弃修改",
  saved: "已保存",
  dirty: "有未保存修改",
  clean: "无修改",
  empty: "尚未读取到模型目录，正在等待宿主路由就绪…",
  columnEnable: "启用",
  columnModel: "模型",
  columnMaxContext: "最大上下文",
  columnContextBudget: "DSH 上下文预算",
  contextUnknown: "未知",
  fixed: "固定",
  cli: "CLI",
  error: "读取失败",
  retrying: "宿主路由尚未挂载，正在自动重试…",
};

export const en: CardCopy = {
  navLabel: "DuMate",
  title: "DuMate model management",
  subtitle: "Local DuMate catalog · local DSH context budget · explicit save",
  refresh: "Refresh catalog",
  save: "Save",
  discard: "Discard changes",
  saved: "Saved",
  dirty: "Unsaved changes",
  clean: "No changes",
  empty: "No model catalog loaded yet; waiting for the host route…",
  columnEnable: "Enable",
  columnModel: "Model",
  columnMaxContext: "Max context",
  columnContextBudget: "DSH context budget",
  contextUnknown: "Unknown",
  fixed: "Fixed",
  cli: "CLI",
  error: "Load failed",
  retrying: "Host route not mounted yet, retrying automatically…",
};
