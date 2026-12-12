/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无（模型页插槽沿用 src/model-card.tsx 的 CardInjected 契约）
 * 改动了什么：提供 DSH 模型页入口条目与 dialog 懒加载（首次打开才挂载 DumateModelCard），样式从内联迁至 src/model-style.ts；
 *             每次打开弹窗递增 openRevision，卡片据此主动重查一次最新积分。
 */
import React from "react";
import { DumateModelCard, type CardInjected } from "./model-card";
import { modelStyle } from "./model-style";

export function DumateModelEntry(props: CardInjected): React.ReactElement {
  const { t } = props;
  const dialog = React.useRef<HTMLDialogElement>(null);
  // 打开次数既是「是否已挂载」的懒加载开关，也是卡片的刷新信号：每次打开递增一次，
  // 卡片据此主动重查积分，而不是复用上次打开时的落盘快照。
  const [opens, setOpens] = React.useState(0);
  return <section className="dm-entry" aria-label={t("navLabel")}>
    <div><style>{modelStyle}</style><strong>{t("navLabel")}</strong><small>{t("subtitle")}</small></div>
    <button type="button" aria-haspopup="dialog" onClick={() => {
      setOpens((current) => current + 1);
      dialog.current?.showModal();
    }}>{t("moreSettings")}</button>
    <dialog ref={dialog} className="dm-dialog" aria-label={t("title")}>
      <div><button type="button" className="dm-close" aria-label={t("closeSettings")} title={t("closeSettings")} onClick={() => dialog.current?.close()}>×</button></div>
      {opens > 0 && <DumateModelCard {...props} openRevision={opens} />}
    </dialog>
  </section>;
}
