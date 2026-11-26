/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：提供模型页设置弹窗。
 */
import React from "react";
import { DumateModelCard, type CardInjected } from "./model-card";

const border = "1px solid var(--dsw-alias-settings-card-stroke, #80808055)";
const button: React.CSSProperties = {
  border, borderRadius: 8, padding: "6px 12px", color: "inherit", background: "transparent",
  font: "inherit", cursor: "pointer", flexShrink: 0,
};

export function DumateModelEntry(props: CardInjected): React.ReactElement {
  const { t } = props;
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [visited, setVisited] = React.useState(false);
  return <section aria-label={t("navLabel")} style={{ border, borderRadius: 12, padding: 16,
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap",
    background: "var(--dsw-alias-settings-card-fill, transparent)" }}>
    <div><strong>{t("navLabel")}</strong><div style={{ fontSize: 13, opacity: 0.75 }}>{t("subtitle")}</div></div>
    <button type="button" aria-haspopup="dialog" style={button} onClick={() => {
      setVisited(true);
      dialog.current?.showModal();
    }}>{t("moreSettings")}</button>
    <dialog ref={dialog} aria-label={t("title")} style={{ boxSizing: "border-box", border, borderRadius: 12,
      width: "min(880px, 96vw)", maxHeight: "90vh", overflow: "auto", padding: 16,
      background: "var(--dsw-alias-bg-module-platform, Canvas)", color: "var(--dsw-alias-label-primary, CanvasText)" }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" style={button} onClick={() => dialog.current?.close()}>{t("closeSettings")}</button>
      </div>
      {visited && <DumateModelCard {...props} />}
    </dialog>
  </section>;
}
