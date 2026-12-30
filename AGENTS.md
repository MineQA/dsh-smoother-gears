# @onesnowmen/dsh-smoother-gears 维护说明

本目录是独立的 DSH 插件 `@onesnowmen/dsh-smoother-gears`，基于上游 `@ddraveller/smoother-dsh` v1.8.2 源码改版，**不是上游仓库，也不是 DSH 主程序源码**。修改前先读 [README.md](README.md) 的界面、预算事务与数据边界；用户需求优先。

## 边界

- 保持运行时挂载 id `dsh-smoother-gears`、客户端命名空间、API 路径和存储域独立；npm 包身份是 `@onesnowmen/dsh-smoother-gears`，不要改回上游名字，也不要读取原版插件的私有存储来做迁移。
- 首个公开稳定版为 `1.8.3`，GPL-3.0-only，公开发布到 npm；后续发布须由用户明确要求，使用新的补丁 SemVer，不覆盖已发布版本，不恢复上游 Trusted Publishing，也不改回原版包名。公开源码在 MineQA 的公开 GitHub 仓库，标签为 `v1.8.3`。
- `LICENSE`、`NOTICE` 和 [CHANGELOG.md](CHANGELOG.md) 的上游历史保留；本分支的新发布记录加在最上方，旧的 `1.8.2-local.1` 条目保留为未发布历史。不要擅自强推、改写已公开历史、移动或删除公开标签或覆盖原版安装目录。`node_modules/` 不入库，`dist/`、源码、文档和 `docs/assets` 截图是有意跟踪的交付内容。
- 实际上下文、输出和压缩值仍由 DSH 原生配置保存。三挡只提交配套整数；不要把挡位名存成模式，不要改 DSH 主体或推理/团队记忆。可持久化的只是“选择哪套配套算法”的全局偏好。

## 当前实现地图

- [context-gears.js](modules/composer-sliders/context-gears.js)：纯预算推导。三挡为模型原生最大窗口的 25%／50%／100%，向下取整千。`pairedGearOutput` / `planGearChoice` 显式接收 `mode`，并导出 `OUTPUT_PAIRING_MODES`、`DEFAULT_OUTPUT_PAIRING='proportional'`、`shouldCommitGear`。
  - **新版 proportional（默认）**：小挡先算 `P × 25%/50%`，再取不超过目标与可行值 `F` 的最大常用预设 `256K/128K/64K/32K`；预设超过预算继续下探。`P≥32K` 但比例目标低于 32K 时用最小预设 32K（须可行且≤P）；`P<32K` 保持原值、不抬高、不生成自动记忆。`P=384K` 得 `384/128/64K`。
  - **旧版 legacy**：保留原行为，小挡在 `min(P,F)` 下取最大常用预设，低于最小预设时取合法且不超过上限的最大整千；`P=384K` 得 `384/256/128K`。
  - 最大挡不改比例，恢复原生窗口与原上限 `P`。`nativeRestore:true` 仅用于 `baselineGenerated:true` 的自动记录走原生恢复非整千输出上限；非自动非整千仍不可直接写入。
  - `shouldCommitGear(selectedKey, gear)`：不同挡位可提交；已选中的挡位只有 `gear.action !== 'keep'` 时允许再次提交，用于切换模式后重算配套输出。
- [index.js](modules/composer-sliders/index.js)：主机 `gear/context/output/threshold` 串行写入，`read` 只读不入写队列。小挡先降输出后降窗，升挡先升窗再升输出；写入前登记补偿，失败逆序恢复原生值、精确 journal 和旧自动记忆。最大挡只释放自动生成的记录。活动生成保护只在 `agent.status==='running'` 且冻结的 `requestHeader.config.maxTokens > gear.value` 时写前409拒绝；这是写前检查，不是覆盖整个异步生命周期的容量锁，也不是主程序竞态修复。
- 独立自动记忆：`dsh_smoother_gears_gear_memory` v1 的 `output` 表，键 `JSON.stringify([provider, model])`，值 `{ceiling, applied, baselineGenerated}`。偏好 `dsh_smoother_gears_preferences` v2 的 `baseline` 仍保存原生恢复 journal；只清本事务自动生成的条目，不动其它路由既有手动 baseline（本机有无关 `hy4-flash` 手动记录）。手动调输出清除自动记忆并以手动值为新 ceiling；普通打开、切模型、回读不写。旧版 `applied=256000` 与新版的 `applied=128000` 共用结构，不需要迁移。
- 模式偏好：独立域 `dsh_smoother_gears_output_pairing` v1、表 `preference`、键 `default`，值为 `proportional` 或 `legacy`，缺失时新版。**DSH 存储不允许向既有 preferences v2 单元追加表**（实测会报 `invalid table name` 并激活失败），所以用第四个独立域，不要改回向旧单元加表。`gearMode` 动作只写这条偏好，走同一个 `saveModel` 串行队列但不写原生预算、不删记忆、不动 journal；失败旧模式继续有效。`read` 响应顶层 `outputPairing` 给出实际模式，所有 gear 响应也经 `readLimits` 带上它。
- [client.js](modules/composer-sliders/client.js)：三挡只展示主机证明可达的选项，保存中禁用；底栏 `.lcsl-context` 是 `aria-hidden` 的纯数字实际窗口徽标。`OutputPairingControl` 只在「预算微调」`BudgetControls view="tune"` 页头下方渲染：`role="switch"`、`aria-checked` 对应新版、主题色轨道复用 `.lcsl-switch`；状态文字/公式/示例/范围均有中英 `messages`。点击后等主机确认才更新状态并只读刷新 `read`，失败显示本地化错误。一级菜单和底栏不显示开关。`ContextGearOverview` 根据主机 `gear.action` 使用 `shouldCommitGear` 决定是否响应已选中挡位。微调面板高度上限及相关定位阈值是 **440px**（`max-height: min(440px, …)`、help fallback 440px、`placeAbove` 比较 440）：这是为了在实机窗口里完整容纳开关、说明与三条滑杆（含底部压缩比例），不要误缩回 375px；替换说明文案或增删行后应重新在真实窗口核对。**选中挡位样式与推理等级选中态相同**：`.lcsl-gear[aria-pressed='true']`（含选中 hover）只设蓝字 `--dsw-alias-state-business-primary` 和浅蓝底 `--dsw-alias-state-business-tertiary`，数值继承文字颜色；不得再给选中挡位加 `border-color` 或额外蓝边。分段按钮共用的中性 `border-l1`、相邻分隔规则、未选态及 `data-custom` 箭头强调色保持不变；键盘 `:focus-visible` 蓝色轮廓是可访问性提示，不属于常驻选中描边。

## 修改与验证

- 改了 `modules/`、入口或清单后先构建再验证：`node bundle.mjs`，然后 `node --test --test-isolation=none --test-reporter=spec`。Windows 下省略 `--test-isolation=none` 可能因测试子进程权限失败；Node 不在 PATH 时用本机 runtime 路径调用同一命令。
- 当前自动化：**136 项通过、0 失败、0 跳过**；`context-gears.test.js` 14 项覆盖窗口比例、两套输出规则、预算更紧下探、低上限、精确恢复与可重选判定；`gear-budget.test.js` 19 项覆盖真实序列化、默认新版、持久模式只写偏好、重开、旧版/新版重应用、写入失败、活动冻结、非整千输出及落盘后抛错补偿。`preferences.test.js` 的存储桩覆盖三个独立域。改动后以实际输出更新 README/CHANGELOG/本文件，不沿用旧数字。
- `dist/` 虽为运行产物但属于交付内容；源码改动后必须重建并确认 `dist/` 含最终规则及开关文案、无旧命名空间或临时诊断输出。只改文档不需要重建。
- 改动界面时在真实 DSH 窗口检查二级页布局、开关颜色/状态/公式、保存中与失败、键盘 Esc/焦点、再次点击已选中挡位以及重载后持久化。运行中重载用当前插件管理器停用/启用本包，不另起服务器。真实模型写入后恢复用户基线与自动记忆；不要绕过活动生成保护，不把自动测试当成实机证据。
- [docs/assets](docs/assets) 中 `balanced-500k.png`、`budget-fine-tune.png`、`context-gears.png`、`guard-running.png`、`numeric-badge-500k.png` 是 2026-12-27 **旧规则构建**的真实截图，保留为历史证据，不能当作新版界面截图。`output-rule-proportional.png`、`output-rule-legacy.png`、`output-rule-proportional-light.png`、`output-rule-restored.png` 是 2026-12-29 双模式功能验收构建的真实窗口证据，均为原始 `2242×1368` CUA 截图的同一无重绘裁剪 `(1100,600,1800,1368)` → `700×768 RGB`，不调色、不缩放、不重绘；原始 RGBA 截图 SHA-256 依次为 `64659baf7ac96d6f4abff67eeda9db6e8ac6a093ce36c3b231b2845d50cf8d96`、`430d5aca8eec2ccc8a075ccf18f944e815f306f7886e95e5e0e6962040ca6ac7`、`93c161cd3b10ee18b46d2d81710c54ba8a9fb5ae2dfc6641215b010dbd7c401b`、`79d41ab5ac074d68387335bc8f35daf67a0d8f70fc3980a3d7d81bd87197dbbc`。2026-12-30 选中态 CSS 修订后重建并真实重载的窗口另存 `gear-selected-style.png`：同一原始尺寸 `2242×1368` 的无重绘裁剪 `(1155,894,1637,1258)` → `482×364 RGB`，原始截图 SHA-256 `5de189ee8bba51bc729b4e1f298d3a467b5b6d25406d7feeae2dfb8c799bb408`；该图中最大选中与下方 High 同框，可直接核对两者底色与蓝字。新界面证据不得用旧图、示意图冒充；未来改界面后须重新用最终构建真实窗口取得并更新说明。

## 本机预览

- 2026-12-30 切到在线发布后，desktop profile **不再链接本目录**：依赖为 registry 的 `@onesnowmen/dsh-smoother-gears@1.8.3`，Host 行 active。本目录是公开源码与后续开发源；这里的改动不会热更新已安装的 registry 副本。若选择本地开发链接，先明确移除 registry 版本并重新链接，完成后再切回。公开源码、依赖与锁文件仍独立于上游 `@ddraveller/smoother-dsh`，不要读取原版私有数据或安装其副本。
- 只清理确认属于本任务的临时物；不要删除 `node_modules`、`dist`、正式截图资产、真实用户存储或原版数据。

## 最终本地状态（维护速查）

- 稳定源码：`E:\dshTemp\dsh-smoother-gears`（公开 `main` 与标签 `v1.8.3`）。desktop profile 已于 2026-12-30 从目录链接切到 registry 的 `@onesnowmen/dsh-smoother-gears@1.8.3`；插件管理器记录 Host 行 active。工作区 `node_modules` 只用于开发构建；更新在线副本须发布补丁版本并在线更新，或明确执行本地重新链接流程。
- 本机 Node：`C:\Users\OneSnowmen\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\node\bin\node.exe`。历史开发构建（`1.8.2-local.1`，未发布）的 `dist/host.js` 808,084 字节 / SHA-256 `483b39592e01a6b695bbbffb35876af975a3e46a0f3bd63d4877e628e32ff386`，`dist/client.js` 226,844 字节 / SHA-256 `4e41626331c2bdfde7461be25bf1b0ff890e6ec4f525a693a6d6d0f1f19457a5`。最终产物（含 2026-12-30 选中态 CSS 修订后的重建）已真实停用再启用本包，两次 `application: applied`；全套自动化仍 136 通过。2026-12-29 双模式功能验收时的旧客户端为 226,991 字节 / SHA-256 `05f4b0984727d1ad400991202f78498496174c1f4e48ba194bab33f1ca0e4b93`，两者仅差选中挡位 CSS；改源码后须重新构建并更新这里。**公开 `1.8.3` 构建**：`dist/host.js` 805,329 字节 / SHA-256 `974ee6cab63b6e1cea0db2ee0c15a3f987f75d05c6227db52264bc4be84cfef3`，`dist/client.js` 225,160 字节 / SHA-256 `5792d99fa0ab3e9646e075ec06d462d7c74d900d9e2d069cfc4b59dc59d1a01f`；Host 可执行代码与历史构建去除生成路径注释后相同，Client 仅嵌入包名改为 scoped 并相应调整注释，逻辑未变。
- 存储：`dsh_smoother_gears_gear_memory.json`（自动记忆）、`dsh_smoother_gears_preferences.json`（effort/team/baseline）、`dsh_smoother_gears_output_pairing.json`（模式偏好，首次切换时创建）。**2026-12-29 最终验收并再次重载后**：自动记忆 `output:{}`；原生偏好 `baseline` 只保留既有 `["AxonHub","hy4-flash"]` 手动记录（max 533000 / lastApplied 266000 / restoreFromBase:false），`effort` 的 `deepseek-v4-flash` 为 `high`，`fast:{}`，`team.default:false`；`output_pairing.preference.default:"proportional"`。这些都是用户状态，不可清掉或替用户改成 legacy。
- 已知限制：活动生成保护是写前检查与补偿，不是全生命周期锁，运行中标签不必然命中拒绝。2026-12-27 旧规则构建的历史验收含原生恢复及实拍 guard 拒绝。2026-12-29 双模式功能验收构建已真实完成：新版默认→旧版只写偏好且原生/记忆时间戳不变→旧版下重选均衡输出升至256K→重载仍旧版且500K/256K→切回新版不改256K→新版重选均衡降至128K→新版轻量成功写入250K/64K→最大恢复1M/384K并清自动记忆→再次重载仍新版与原生预算。2026-12-30 CSS 修订后的最终构建再次重载并实机核对原生1M／High下的选中样式：最大蓝字浅蓝底（实测底色 RGB `(228,237,253)` 与 High 一致）且无蓝色描边，悬停选中项保持底色，仅读界面未写预算或偏好。未在最终构建上实机回归的部分：整个桌面进程退出重开、强制落盘异常后的界面回滚、空闲时手动拖动、600K 等其它模型界面；自动化已覆盖事务/重开/补偿，不冒称这些做过最终版鼠标验收。README 对应记录为事实来源。
- GitHub：`origin` 为 `git@github.com:MineQA/dsh-smoother-gears.git`，公开仓库、默认分支 `main`。发布标签 `v1.8.3` 指向公开源码；部署认证只留在仓库外，绝不写入共享文档、包或提交。不要强推历史。

## 发布与验收

- **现行正常发布只走 GitHub Actions 的 npm Trusted Publishing（OIDC）**，不在本机运行 `pnpm publish`/`npm publish`，不在 GitHub Secrets、仓库或包内保存 `NPM_TOKEN`。两个公开仓库独立维护：本仓库的工作流是 `.github/workflows/ci.yml` 和 `.github/workflows/publish.yml`，npm 包设置绑定 `MineQA/dsh-smoother-gears`、工作流文件名 `publish.yml`、Environment `npm-release`；GitHub 仓库同名 Environment 对 `v*` 标签部署，并配置发布审批。
- 日常推送 `main`/PR 由 `ci.yml` 在 GitHub 托管 Ubuntu、Node 24 上执行 `npm ci`、重建、`git diff --exit-code -- dist`、全套测试、预检规则检查和真实 `npm pack --dry-run` 清单检查。它没有 `id-token: write`，不会发布；手动分派 `publish.yml` 只跑同样的验证，标签事件才会进入 OIDC 发布 job。
- 正式发布步骤：在 `main` 更新 `package.json` 版本、`package-lock.json` 顶层与 `CHANGELOG.md`，通过 CI 后合并；由受保护的发布角色创建匹配的版本标签 `v${version}` 并推送。工作流自动验证标签精确等于 `v${version}`、提交是 `origin/main` 祖先、正式版本尚不在公共 registry，再经 `npm-release` 审批后仅发布 job 获短期 `id-token: write`，用 `npm publish --provenance --access public --tag latest` 发布。不要移动标签或重跑已成功的版本。
- `scripts/release-preflight.mjs` 是无第三方依赖的发布闸门：检查 scoped 包名、稳定 SemVer、GPL-3.0-only、public access、仓库地址、npm CLI、真实归档及（release 模式）标签/祖先/registry。其 `scripts/release-preflight.check.mjs` 用离线规则用例验证拒绝路径；`--structural` 用于 CI/手动干跑，不发布。`scripts/` 与 `.github/` 不进入 npm 包。GitHub 托管 runner 直接调用系统 npm；本机无系统 npm 时可用 `RELEASE_NPM_CLI=<npm-cli.js 路径>` 让 Node 直接执行该工具，这只是工具路径，不是凭据。
- 依赖安装版 DSH Electron/Schemastery 的测试与实机交互仍属本地回归；Ubuntu CI 运行完整 smoother Node 测试，不声称执行了真实桌面点击。任何新正式版本发布后，等 registry 传播完成再匿名核验版本、integrity/provenance，并在隔离 profile 安装；不要用刚 `npm publish` 返回后的同 job 立即回读作为唯一成功条件。
- **2026-12-30 自动发布落地记录**：工作流、预检及说明提交 `7cb25ef` 已推送到公开 `main`。推送 CI [52714630732](https://github.com/MineQA/dsh-smoother-gears/actions/runs/52714630732) 成功；手动分派 [52736392206](https://github.com/MineQA/dsh-smoother-gears/actions/runs/52736392206) 的 `workflow_dispatch` 验证 job 成功、发布 job 被条件跳过，没有产生新的 npm 版本。npm 包设置已实际保存 GitHub Actions Trusted Publisher：`MineQA/dsh-smoother-gears` / `publish.yml` / `npm-release`，允许 `npm publish`（直接发布所需）与固定的 `npm stage publish`，未授予独立 dist-tag 管理；保存后重新打开可见该绑定及 `Pending validation`。GitHub 同名 Environment 已保存：Required reviewers 包含 `MineQA`，未启用管理员绕过、等待计时器或 self-review 禁项；部署规则仅允许 `v*` 标签（零分支、一标签）。**Pending validation 表示首条 OIDC 信任尚未被真实发布使用过，不是已成功由 Actions 上线**；npm 页面要求在下一次发布后完成验证，本次配置显示须在 2027-01-01 10:39 UTC 前发布，否则按 npm 提示处理失效/重建。截至记录时公共 registry 仍 `latest=1.8.3`，没有新版本。
- 首次本机手工发布的历史证据保留如下；它解释了如何完成 2026-12-30 的 `1.8.3` 和后续 OIDC 信任配置的来源，不再是后续版本的操作指导。

- 发布物只从干净的公开标签对应工作树制作。先运行构建与全套测试，再用真实 npm/pnpm 打包工具生成归档；检查实际文件清单包含预构建 `dist/`、模块源码、入口、`bundle.mjs`、锁文件、LICENSE、NOTICE 及原有资产，且不含 `.git`、`node_modules`、临时日志或凭据。
- npm 包名为 `@onesnowmen/dsh-smoother-gears`，scoped 包必须公开访问，首个稳定版为 `1.8.3`。发布前确认 npm 身份、2FA、名称可用性及公开标签；发布后核对 registry 元数据与匿名下载。不要把本地打包成功当作已经上线。
- **2026-12-30 实际发布与切换记录**：`onesnowmen` 交互认证并完成 2FA 后发布 `@onesnowmen/dsh-smoother-gears@1.8.3`。registry 匿名读取 200，`latest=1.8.3`，GPL-3.0-only，发布时间 `2026-12-30T07:59:50.260Z`；公开 tarball 匿名下载 790,715 字节，与本地产物逐字节相同，SHA-256 `9496d67690d21304625d15a93af4ea855ee5a7d0f72137e82511eaaad5ee742c`，SHA-512 integrity 与 registry 相符。npm 新包暂存过程中 registry 自动出现内部 `0.0.0-stage` 占位版本，稳定 `latest` 指向正式 `1.8.3`，不要删除或覆盖该占位或已发布版本。
- 干净隔离 DSH profile `online-smoke` 通过真实 `dsh plugin --profile online-smoke add @onesnowmen/dsh-smoother-gears@1.8.3` 从 registry 安装成功，依赖记录为精确版本 `1.8.3` 而非 `link:`，`--dump-config` 解析为 scoped 包；安装副本 `dist/host.js`、`dist/client.js`、`build.lock.json` 哈希与发布归档一致。本机 desktop 随后由插件管理器移除旧目录链接包并安装此 registry 版本，`application: applied`，`list_plugins` 显示 `@onesnowmen/dsh-smoother-gears` enabled 且 `fiberPhase: active`。切换前后三个用户存储文件 SHA-256 均不变，未重新写入预算或偏好。
