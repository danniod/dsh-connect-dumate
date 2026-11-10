/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：用精确 id 核验表取代上游多模态标记的前缀/族匹配；未收录的 id 一律返回「待核实」，
 *             绝不按型号前缀或模型族推断能力。默认表为空（第 4 项实测缺失，见 docs/DESIGN.md §4），
 *             只有经真实取证后显式登记的 id 才会被视为已核实；可选注入表仅用于测试与后续取证登记。
 */
import type { ModalityStatus } from "./contract";

/** 已核实的精确 id 表；当前为空，凡未登记一律「待核实」。 */
export const VERIFIED_MODALITIES: Readonly<Record<string, readonly string[]>> = Object.freeze({});

export interface ModalityVerdict {
  status: ModalityStatus;
  input: readonly string[];
  note: string;
}

export function modalityOf(
  id: string,
  table: Readonly<Record<string, readonly string[]>> = VERIFIED_MODALITIES
): ModalityVerdict {
  const known = Object.prototype.hasOwnProperty.call(table, id) ? table[id] : undefined;
  if (known !== undefined) {
    return { status: "verified", input: known, note: "exact-id verified" };
  }
  return { status: "pending", input: ["text"], note: "pending verification" };
}
