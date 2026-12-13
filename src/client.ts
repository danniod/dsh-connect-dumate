/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准
 * 参考了什么：client 入口的 locale.register / locale.bind / slots.inject / 模型页入口四段装配，以及 configForms 的 settingsScope 注入
 * 改动了什么：只保留模型管理卡片所需的最小装配；文案改为精简模型行与本地 DSH 上下文预算的中英双语键；
 *             inject 只声明浏览器运行时服务名 slots / locale（不是 npm 包名），否则整个 client 模块会一直 pending、设置页不注册；
 *             keyed 插槽的行 id 一律取独立的 CORDIS_ROW_ID（row key 按宿主约定写成 id#id），不复用其它插件条目；
 *             0.3.0 起不传 priority（由浏览器端 facade 自动分配，传入也会被覆盖）；
 *             卡片失败被局部捕获且不影响 host provider；未声明服务用 ctx.get(name) 安全读取；
 *             1.0.1 起在 conversation.input.right（紧贴模型选择器左侧）注册积分徽标，模型选择走宿主 modelDirectories 的
 *             会话快照，未挂载或形状不符时徽标只隐藏、不影响其它注册。
 */
import { LOCALE_NAMESPACE, CORDIS_ROW_ID } from "./contract";
import type { CardCopy } from "./contract";
import { DumateModelCard } from "./model-card";
import { DumateModelEntry } from "./model-entry";
import { DumatePointsChip } from "./points-chip";
import { isChipStore, type ChipInjected, type ChipSelectionState, type ChipStore } from "./chip-state";
import { zh, en } from "./locale";

interface MinimalContext {
  effect(execute: () => unknown, label?: string): unknown;
  get(name: string): unknown;
  locale: {
    register(namespace: string, copy: Record<string, CardCopy>): unknown;
    bind(namespace: string): (key: keyof CardCopy) => string;
  };
  slots: {
    inject(slot: string, factory: () => unknown): unknown;
    register(descriptor: Record<string, unknown>, component?: unknown): unknown;
  };
}

export const name = CORDIS_ROW_ID;
/** Cordis fiber.inject 门检的是运行时服务名；写成 npm 包名会让本模块一直 pending，配置页不会注册。 */
export const inject = ["slots", "locale"];
export { zh, en };
export const translator = { zh, en };

/**
 * 会话的模型选择快照：宿主 ui-model-selection 的 modelDirectories 未挂载、该会话没有绑定或快照形状不符时返回 null，
 * 徽标据此只隐藏自己，不让整个 client 装配失败。
 */
function selectionStoreOf(ctx: MinimalContext, sessionId: string): ChipStore<ChipSelectionState> | null {
  const directories = ctx.get("modelDirectories") as
    { directoryFor?: (id: string) => { store?: unknown } | undefined } | undefined;
  if (typeof directories?.directoryFor !== "function") return null;
  try {
    const store = directories.directoryFor(sessionId)?.store;
    return isChipStore<ChipSelectionState>(store) ? store : null;
  } catch {
    return null;
  }
}

export function apply(ctx: MinimalContext): void {
  try {
    ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { zh, en }), "dsh-connect-dumate: card copy");
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    const forms = ctx.get("configForms") as {
      describe(): { getSnapshot(): { view?: { namespaces?: readonly string[] } } };
      get(namespace: string): unknown;
    } | undefined;
    let settingsScope: unknown;
    if (forms?.describe) {
      const namespaces = forms.describe().getSnapshot().view?.namespaces;
      if (namespaces === undefined || namespaces.includes(CORDIS_ROW_ID)) {
        settingsScope = forms.get(CORDIS_ROW_ID);
      }
    }
    const injectProps = () => (settingsScope === undefined ? { t } : { t, settingsScope });
    const registerCard = (slotName: string, key: string): void => {
      ctx.slots.inject(slotName, () => ctx.slots.register(
        { name: slotName, key, inject: injectProps },
        DumateModelCard,
      ));
    };
    registerCard("plugins.bundle.config", CORDIS_ROW_ID);
    registerCard("plugins.row.config", CORDIS_ROW_ID + "#" + CORDIS_ROW_ID);
    ctx.slots.inject("settings.models.footer", () => ctx.slots.register(
      { name: "settings.models.footer", id: CORDIS_ROW_ID, order: 40, inject: injectProps },
      DumateModelEntry,
    ));
    // 会话作用域插槽的 inject 工厂按位置收到 sessionId；徽标只依赖它解析到的模型选择快照与文案。
    const chipProps = (sessionId: string): ChipInjected => {
      const injected: ChipInjected = { t, model: selectionStoreOf(ctx, sessionId) };
      if (settingsScope !== undefined) injected.settingsScope = settingsScope as ChipInjected["settingsScope"];
      return injected;
    };
    ctx.slots.inject("conversation.input.right", () => ctx.slots.register(
      { name: "conversation.input.right", id: CORDIS_ROW_ID, order: 40, inject: chipProps },
      DumatePointsChip,
    ));
  } catch (error) {
    console.error("dsh-connect-dumate: client presentation failed", error);
  }
}
