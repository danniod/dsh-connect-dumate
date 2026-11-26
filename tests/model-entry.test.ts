/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：验证模型页设置弹窗。
 */
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DumateModelEntry } from "../src/model-entry";
import { DumateModelCard } from "../src/model-card";

afterEach(() => vi.restoreAllMocks());

it("opens the complete card lazily and keeps it mounted when the dialog closes", () => {
  const nativeDialog = { showModal: vi.fn(), close: vi.fn() };
  vi.spyOn(React, "useRef").mockReturnValue({ current: nativeDialog });
  let visited = false;
  vi.spyOn(React, "useState").mockImplementation(() => [visited, (next: unknown) => { visited = next === true; }]);
  const props = { t: (key: string) => key, settingsScope: { getSnapshot: () => ({}), subscribe: () => () => {} } };
  const render = () => {
    const [, trigger, dialog] = DumateModelEntry(props).props.children;
    const [header, content] = dialog.props.children;
    return { trigger, close: header.props.children, content };
  };
  expect(render().content).toBe(false);
  render().trigger.props.onClick();
  expect(nativeDialog.showModal).toHaveBeenCalledOnce();
  expect(render().content).toMatchObject({ type: DumateModelCard, props });
  render().close.props.onClick();
  expect(nativeDialog.close).toHaveBeenCalledOnce();
  expect(render().content.type).toBe(DumateModelCard);
});
