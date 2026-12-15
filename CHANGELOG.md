# Changelog

本文件由 .github/workflows/release.yml 在推送 tag 时自动生成。格式遵循 Keep a Changelog，版本号遵循 Semantic Versioning。







## [1.0.2] - 2026-12-15

### Features

- feat: 多模态自动模型公布 L0-L2 三档（1.0.2）

### Docs

- docs: 1.0.2 版本号、发布规程与中英双语文档同步三档口径
- docs: update CHANGELOG for v1.0.1

## [1.0.1] - 2026-12-13

### Features

- feat: 输入框 DuMate 积分徽标与账号池小窗（1.0.1）

### Fixes

- fix: 主域切换到 dumate.baidu.com，积分接口换域兜底

### Docs

- docs: 在 DESIGN 里补记积分余额/流水的换域兜底口径
- docs: 补插件用法文档、实测口径与三种安装方式
- docs: update CHANGELOG for v1.0.0

## [1.0.0] - 2026-12-13

### Features

- feat: 适配 DSH 0.3.0-rc.1 宿主版本线

### Docs

- docs: update CHANGELOG for v0.3.6

## [0.3.6] - 2026-12-12

### Features

- feat: cloud-only model catalog, session expiry handling, points refresh

### Docs

- docs: update CHANGELOG for v0.3.5

## [0.3.5] - 2026-12-09

### Features

- feat: decouple check-in and draw, add independent daily auto-draw

### Docs

- docs: update CHANGELOG for v0.3.4

## [0.3.4] - 2026-12-08

### Features

- feat: fold dm-auto-model into two channel entries and filter non-chat ids

### Docs

- docs: record trusted publisher validation and pinned test timezone

## [0.3.3] - 2026-12-08

### Features

- feat: 积分余额与即将过期积分落盘缓存，账号列表优先展示并按账号刷新频率定时更新
- feat: 即将过期按 expireDate 升序取最近到期日，并累加同日剩余积分
- feat: 积分流水按积分账单/消耗分 tab，支持账号/起止日期/分页查询、固定高度滚动、时间到分钟
- feat: 积分账单区分免费发放/到期清零/奖励发放并展示失效时间

### Fixes

- fix: 签到改用 console 域并携带 CSRF token，修复"签到未确认，请重试"
- fix: 签到与抽奖按天持久化占位，多次触发仅一次生效

## [0.3.2] - 2026-12-07

### Fixes

- fix: add repository field for npm provenance (0.3.2)

## [0.3.1] - 2026-12-07

### Features

- feat: 0.3.1 points, check-in and draw with provenance fixes

### Other

- refactor(dumate): manage cloud accounts from Models settings
