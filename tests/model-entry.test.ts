/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：验证模型页设置弹窗：懒加载、关闭后保持挂载，且每次打开都递增 openRevision 让卡片重查积分。
 */
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DumateModelEntry } from "../src/model-entry";
import { DumateModelCard } from "../src/model-card";

interface ActionChild { props: { onClick: () => void } }
interface HeaderChild { props: { children: ActionChild } }
interface ContentChild { type: unknown; props: { openRevision: number } }
interface DialogChild { props: { children: [HeaderChild, ContentChild] } }

afterEach(() => vi.restoreAllMocks());

it("opens the complete card lazily, keeps it mounted and re-arms the refresh on every open", () => {
  const nativeDialog = { showModal: vi.fn(), close: vi.fn() };
  vi.spyOn(React, "useRef").mockReturnValue({ current: nativeDialog });
  let opens = 0;
  vi.spyOn(React, "useState").mockImplementation(() => [opens, (next: unknown) => {
    opens = typeof next === "function" ? (next as (prev: number) => number)(opens) : next as number;
  }]);
  const props = { t: (key: string) => key, settingsScope: { getSnapshot: () => ({}), subscribe: () => () => {} } };
  const render = () => {
    const entry = DumateModelEntry(props) as React.ReactElement<{ children: [unknown, ActionChild, DialogChild] }>;
    const [, trigger, dialog] = entry.props.children;
    const [header, content] = dialog.props.children;
    return { trigger, close: header.props.children, content };
  };
  expect(render().content).toBe(false);
  render().trigger.props.onClick();
  expect(nativeDialog.showModal).toHaveBeenCalledOnce();
  expect(render().content).toMatchObject({ type: DumateModelCard, props });
  expect(render().content.props.openRevision).toBe(1);
  render().close.props.onClick();
  expect(nativeDialog.close).toHaveBeenCalledOnce();
  expect(render().content.type).toBe(DumateModelCard);
  render().trigger.props.onClick();
  expect(render().content.props.openRevision).toBe(2);
});
