/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无（CSS 变量沿用 DSH 设计系统 dsw-alias-*）
 * 改动了什么：把 src/model-entry.tsx 内联的设置弹窗样式抽为独立 modelStyle 字符串常量，并补齐 tab 分区、账号表格、窄屏容器查询与响应式布局；
 *             追加输入框积分徽标的 .dm-chip-* 样式（胶囊按钮、贴徽标上方的 popover 账号池小窗、活跃/停用/异常标记）。
 */
export const modelStyle = `
.dm-entry,.dm-settings{--line:var(--dsw-alias-settings-card-stroke,color-mix(in srgb,currentColor 18%,transparent));--accent:var(--dsw-alias-label-primary,CanvasText);color:var(--dsw-alias-label-primary,CanvasText);font:inherit;overflow-wrap:anywhere}
.dm-entry *,.dm-settings *{box-sizing:border-box}
.dm-entry{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--dsw-alias-settings-card-fill,transparent)}
.dm-entry small{display:block;margin-top:3px;opacity:.75}
.dm-dialog{width:min(880px,calc(100% - 24px));height:min(680px,90dvh);max-height:90dvh;overflow:hidden;border:1px solid var(--line);border-radius:12px;padding:0;background:var(--dsw-alias-bg-module-platform,Canvas);color:inherit}
.dm-dialog::backdrop{background:rgba(0,0,0,.38)}
.dm-entry button,.dm-settings button,.dm-settings select{font:inherit;color:inherit;border:1px solid var(--line);background:transparent;border-radius:6px;padding:5px 10px;cursor:pointer}
.dm-entry .dm-close{position:absolute;right:14px;top:15px;font-size:20px;line-height:1;border:0}
.dm-settings{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr);padding:24px;container-type:inline-size}
.dm-settings header{padding-right:28px;padding-bottom:18px;border-bottom:1px solid var(--line)}
.dm-settings h2{margin:0;font-size:1.35rem}
.dm-subtle,.dm-hint{font-size:.87em;opacity:.76}
.dm-settings [role=status]{margin-top:4px}
.dm-content{min-height:0;overflow:auto;overscroll-behavior:contain;padding:4px}
.dm-layout{min-height:0;display:grid;grid-template-rows:minmax(0,1fr);grid-template-columns:minmax(112px,22%) minmax(0,1fr);gap:26px;margin-top:22px}
.dm-nav{display:flex;flex-direction:column;align-items:stretch;gap:3px}
.dm-nav button{text-align:start;border:0}
.dm-nav .dm-main-tab{font-weight:700;margin-bottom:9px;padding-block:9px;border-bottom:1px solid var(--line);border-radius:0}
.dm-nav small{padding:4px 10px;font-size:.75em;opacity:.72}
.dm-nav [aria-selected=true]{background:color-mix(in srgb,var(--accent) 10%,transparent);font-weight:650}
.dm-nav button:hover,.dm-entry button:hover:not(:disabled),.dm-settings button:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 8%,transparent)}
.dm-settings h3,.dm-settings h4{margin:0}
.dm-block{display:grid;grid-template-columns:minmax(0,1fr);gap:9px}
.dm-block+.dm-block{margin-top:20px;padding-top:16px;border-top:1px solid var(--line)}
.dm-row,.dm-account-controls,.dm-options{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px}
.dm-row a,.dm-settings .dm-action{color:inherit;font-size:.88em;text-decoration:underline;text-underline-offset:3px}
.dm-settings .dm-action{border:0;padding:3px 0}
.dm-settings .dm-primary,.dm-settings .dm-primary:hover:not(:disabled){background:var(--accent);color:var(--dsw-alias-bg-module-platform,Canvas);font-weight:600;border-color:transparent}
.dm-settings button:disabled{opacity:.5;cursor:default}
.dm-settings label{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;max-width:100%}
.dm-settings input{accent-color:var(--accent)}
.dm-settings select{min-width:0;max-width:100%;background-color:var(--dsw-alias-bg-module-platform,Canvas)}
.dm-account{display:grid;gap:6px;padding:12px 0;border-top:1px solid var(--line)}
.dm-account-controls{font-size:.9em}
.dm-settings table{width:100%;border-collapse:collapse;margin-top:14px}
.dm-settings th,.dm-settings td{text-align:start;padding:8px 4px;border-bottom:1px solid var(--line)}
.dm-settings th{font-size:.85em}
.dm-settings ul{margin:0;padding-inline-start:20px}
.dm-account-balance{display:block;margin-top:3px;font-size:.88em;font-weight:600;color:var(--accent);font-variant-numeric:tabular-nums}
.dm-account-expiring{display:block;margin-top:2px;font-size:.82em;opacity:.72;font-variant-numeric:tabular-nums}
.dm-model-accounts{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.dm-model-accounts h3{flex-basis:100%}
.dm-model-account{display:inline-flex;align-items:center;gap:8px}
.dm-model-account.dm-active{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent)}
.dm-auto-model{margin-bottom:14px}
.dm-auto-track{display:grid;gap:7px;padding:10px 0;border-top:1px solid var(--line)}
.dm-auto-track:first-of-type{border-top:0}
.dm-auto-track-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 9px}
.dm-auto-track-head code{font-size:.9em}
.dm-auto-option.dm-active{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent)}
.dm-points{gap:12px}
.dm-points-balance{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px}
.dm-points-expiring{font-size:.85em;font-variant-numeric:tabular-nums}
.dm-points-balance strong{font-size:1.4rem;font-variant-numeric:tabular-nums}
.dm-points-balance span{font-size:.9em;opacity:.75}
.dm-points-controls{display:flex;align-items:end;flex-wrap:wrap;gap:8px 14px}
.dm-points-controls label{flex-direction:column;align-items:flex-start;gap:3px;font-size:.85em}
.dm-points-tabs{display:flex;gap:8px;border-bottom:1px solid var(--line)}
.dm-points-tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;font-weight:600;padding:7px 3px}
.dm-points-tabs button.dm-active{border-color:var(--accent);background:transparent}
.dm-points-scroll{height:320px;overflow:auto;overscroll-behavior:contain;border:1px solid var(--line);border-radius:8px;padding:4px 10px}
.dm-points-scroll ul{list-style:none;padding:0}
.dm-points-scroll li{display:grid;grid-template-columns:minmax(132px,auto) minmax(0,1fr) auto;gap:10px;align-items:center;padding:7px 2px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
.dm-points-scroll li:last-child{border-bottom:0}
.dm-points-scroll li.dm-points-empty{display:block;text-align:center;opacity:.7}
.dm-points-expiry{display:block;margin-top:2px;font-size:.85em;font-weight:400;opacity:.72}
.dm-points-plus{color:#2e7d32}.dm-points-minus{color:#c62828}
.dm-points-pager{display:flex;align-items:center;justify-content:flex-end;gap:12px;font-size:.9em}
.dm-entry :focus-visible,.dm-settings :focus-visible{outline:2px solid Highlight;outline-offset:2px}
@container(max-width:580px) {
.dm-layout{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:18px;margin-top:12px}
.dm-nav{flex-direction:row;flex-wrap:wrap;align-items:center;border-bottom:1px solid var(--line);padding-bottom:8px}
.dm-nav .dm-main-tab{margin:0;flex-basis:100%;border:0}
.dm-nav small{display:none}
.dm-nav button{padding-inline:8px}
.dm-account-controls,.dm-options{align-items:flex-start;flex-direction:column}
.dm-points-controls{align-items:flex-start;flex-direction:column}
.dm-points-scroll li{grid-template-columns:minmax(0,1fr) auto;gap:4px 10px}
.dm-points-scroll li>span:first-child{grid-column:1/-1;font-size:.85em;opacity:.72}
.dm-settings table,.dm-settings tbody,.dm-settings tr{display:block}
.dm-settings thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.dm-settings td{display:flex;align-items:baseline;justify-content:space-between;gap:8px;border:0;flex-wrap:wrap}
.dm-settings td::before{content:attr(data-label);font-size:.82em;opacity:.72}
.dm-settings tr{border-bottom:1px solid var(--line)}}
@media(max-width:480px) {
.dm-settings{padding:16px}}
/* 输入框积分徽标：composer 工具栏里的胶囊按钮与账号池小窗（由 src/points-chip.tsx 注入本样式） */
.dm-chip{--line:var(--dsw-alias-settings-card-stroke,color-mix(in srgb,currentColor 18%,transparent));--accent:var(--dsw-alias-label-primary,CanvasText);display:inline-flex;align-items:center;position:relative;font:inherit;color:var(--dsw-alias-label-primary,CanvasText);overflow-wrap:anywhere}
.dm-chip *{box-sizing:border-box}
/* 与 composer 同排的模型 / 权限触发器对齐：同样的 28px 高、--dsw-radius-sm 圆角、
   13/20 常规字重、透明底与 hover 填充（见宿主 ModelSelect.module.css 的 .trigger）。 */
.dm-chip-toggle{display:inline-flex;align-items:center;gap:4px;height:28px;max-width:220px;padding:0 4px 0 8px;border:0;border-radius:var(--dsw-radius-sm,8px);outline:none;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;line-height:20px;font-weight:400;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap;min-width:0}
@media (hover:hover){.dm-chip-toggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 8%,transparent))}}
.dm-chip-toggle:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,currentColor))}
.dm-chip-brand{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-caption,inherit)}
.dm-chip-sep{flex:0 0 auto;color:var(--dsw-alias-label-caption,inherit);opacity:.6}
.dm-chip-balance{flex:0 0 auto;font-weight:500}
.dm-chip-dialog{width:max-content;min-width:180px;max-width:min(320px,calc(100vw - 16px));max-height:min(320px,60dvh);overflow:auto;border:1px solid var(--dsw-alias-border-l1,var(--line));border-radius:var(--dsw-radius-md,12px);padding:10px 12px;background:var(--dsw-alias-bg-base,var(--dsw-alias-bg-module-platform,Canvas));box-shadow:var(--dsw-elevation-prominent,none);color:inherit}
/* popover 的 UA 样式是 inset:0 + margin:auto，这里让出位置给脚本写入的 left/bottom */
.dm-chip-dialog[popover]{position:fixed;inset:auto;margin:0}
.dm-chip-dialog button{font:inherit;color:inherit;line-height:1;border:1px solid var(--line);background:transparent;border-radius:6px;padding:2px 6px;cursor:pointer}
.dm-chip-dialog button:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 8%,transparent)}
.dm-chip-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.dm-chip-head strong{font-size:.92rem}
.dm-chip-gear{font-size:13px;line-height:1}
.dm-chip-pool{list-style:none;margin:8px 0 0;padding:0}
.dm-chip-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:1px 8px;align-items:baseline;padding:6px 0;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}
.dm-chip-row:first-child{border-top:0}
.dm-chip-row-disabled{opacity:.62}
.dm-chip-row-active{box-shadow:inset 2px 0 0 var(--accent)}
.dm-chip-name{display:flex;align-items:center;gap:6px;min-width:0;font-weight:600}
.dm-chip-name em{font-style:normal;font-size:.75em;font-weight:600;border:1px solid var(--accent);border-radius:999px;padding:0 6px}
.dm-chip-balance{justify-self:end}
.dm-chip-expiring,.dm-chip-flag{grid-column:1/-1;font-size:.82em;opacity:.74}
.dm-chip-flag-error{color:#c62828;opacity:1}
.dm-chip-empty{margin:8px 0 0;font-size:.9em;opacity:.72}
@media(max-width:480px){
.dm-chip-dialog{padding:12px}}
`;
