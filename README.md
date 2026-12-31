# @onesnowmen/dsh-smoother-gears

独立改版的 smoother-dsh：把模型设置里的「总上下文窗口」做成随模型自身最大窗口自适应、并与**最大输出预留**配套事务提交的三挡；底栏只显示实际预算的纯数字徽标，旁边仍可进入「预算微调」。模型列表、推理等级、团队协作、图片编辑和输入框高度仍是原版功能。

> 这是基于上游 [smoother-dsh](https://github.com/KillIsLeakedLove/smoother-dsh) **v1.8.2** 源码的独立分支。首个公开稳定版 **1.8.3** 以 GPL-3.0-only 发布到 npm，包名为 `@onesnowmen/dsh-smoother-gears`；源码、问题反馈与发布标签见 [MineQA/dsh-smoother-gears](https://github.com/MineQA/dsh-smoother-gears)。包名独立，不覆盖原版插件；挂载标识、接口和存储域继续使用 `dsh-smoother-gears`。

## 在线安装

通过 DSH 的插件管理器从 npm 安装 `@onesnowmen/dsh-smoother-gears@1.8.6`。包内已包含运行所需的预构建 Host/Client 文件和 GPL 对应源码，安装不需要构建步骤或额外运行时依赖。**1.8.6 适配 DSH 0.4 系列**，在 `0.4.0-rc.1` 上真实加载验收；声明范围 `>=0.4.0-rc.1 <0.5.0-0`。发布时官方 npm `latest/next` 已到 `0.4.0-rc.2`，其公开说明只有新文件权限与分叉按钮修复，未在本机另装 rc.2。仍使用 DSH 0.3 的用户应保留 `1.8.4`。

当前公开最新版本为 **`1.8.6`**，已于 2027-01-01 通过 GitHub Actions OIDC 发布，desktop 已在线更新到 registry 1.8.6 并复核。1.8.6 优化 K/M 显示与「不可用」说明，三挡、输出规则、存储语义和 DSH 0.4 兼容范围沿用 1.8.5；完整实测见下方 1.8.6 验收记录。

设备上的原生上下文、输出上限、压缩比例与偏好属于用户数据；发布包不会在安装或升级时重置它们。**1.8.5 起完全移除压缩比例调节**：不显示第三滑块或百分比选项，主机也不再接受 `threshold` 写请求。插件仅只读理解原生压缩策略，用来判断上下文与输出预算是否可行并显示估算，绝不改写原生压缩配置。若从以前未公开的本地目录链接迁来，请先停用并移除旧本地条目，再安装 scoped 包，避免同一挂载 id 被加载两次；插件自己的存储域不会因换包名而改名。

<p align="center">
  <img src="docs/assets/dsh-0.4-readonly-budget.png" width="390" alt="1.8.5 在 DSH 0.4.0-rc.1 的真实微调页：输出规则新版蓝色开启，总上下文窗口 1M、最大输出 token 384K，仅有两个滑块，没有压缩比例调节">
</p>

<p align="center"><sub><b>1.8.5 · DSH 0.4.0-rc.1 真实窗口（2026-12-31）</b>：AxonHub / DeepSeek V4.1 Flash 1214、High、原生 1M。微调页保留「小挡输出规则」、总上下文窗口和最大输出两个滑块；旧压缩比例行已移除。点开只读估算后实测显示新公式 <code>⌊min(1,000,000 × 90%, 1,000,000 − 32,768)⌋ = 900,000</code>，并提示约 900K 总输入触发压缩。见下方 1.8.5 验收记录；0.3 旧图保留为历史。</sub></p>

## 改了什么

### 三挡：模型自身最大窗口的 25%／50%／100%

| 挡位 | 配套输出（新版·按比例，默认） | 配套输出（旧版·上限优先） | 模型原生最大 1M 时的窗口 |
| --- | --- | --- | --- |
| 轻量 | 原输出上限的 25%，再向下取合法常用预设 | 在原输出上限与预算内取最大常用预设 | 250K |
| 均衡 | 原输出上限的 50%，再向下取合法常用预设 | 同左列旧版规则 | 500K |
| 最大 | 恢复原生最大窗口与用户原来的最大输出上限 | 同左 | 1M |

- 基准是**模型目录的原生最大窗口** `M`，不是当前保存值、上次挡位或页面宽度。三个理想值为 `floor(M×25%/1000)×1000`、`floor(M×50%/1000)×1000`、`floor(M×100%/1000)×1000`，始终按 1,000 token 对齐；不再用当时的输出预留把整组挡位压成别的百分比。
- 主机逐个检查挡位在该模型、该会话显式预留及当前/下一套压缩策略下是否真的可提交；界面只展示主机证明可达的挡位。若一个都不可达则显示不可用，不画假数值。当前模型 `M=1,000,000`，在输出上限 384,000、压缩 80% 时三挡全部可达，即 **250K／500K／1M**。
- 当前值等于某个挡位值时该挡位选中；其他手动值显示「自定义」并给右侧箭头强调色，不另存「模式」，也不记上次点击。档位只是把配套合法整数提交给主机，实际预算仍保存在 DSH 原生模型配置。
- 原生最大窗口可能不是整千。未改动的原生最大值仍显示为「最大」选中；重复点击已选中的挡位不会写入较小的对齐值。自动化用例验证原生窗口 `1,008,576` 在最大挡下保持不动，先降到 504,000 再选最大，精确恢复 `1,008,576`，并清掉自动产生的恢复历史。
- 打开菜单、切换模型、保存失败后的回读和只读 `read` 不写配置；只有点击不同挡位或真正调整滑块才写。保存期间挡位按钮禁用，避免同一路由的旧滑块定时器覆盖刚点击的挡位。

<p align="center"><img src="docs/assets/gear-selected-style.png" width="420" alt="2026-12-30 选中态修正实拍：最大为蓝字、浅蓝底、无蓝色描边；下方 High 选中态使用同一组主题色"></p>

<p align="center"><sub><b>选中态修正后的真实窗口（2026-12-30）</b>：当前原生 1M／384K／80%、推理 High。选中的「最大」只保留蓝字与浅蓝底，与下方选中的 High 使用同一组主题色；不再给选中挡位染蓝色描边。键盘焦点环仍只在键盘操作时出现。</sub></p>

### 三挡与最大输出配套联动：可切换的新旧规则

设用户真正的输出上限（ceiling）为 `P`。它可能是原生上限；如果之前由本插件的小挡自动降过输出，则从独立记忆恢复真正的 `P`，而不是把当前被压低的值当上限。主机先按目标窗口、显式会话预留、当前/下一套压缩策略计算仍能满足预算的最大整千输出 `F`。三挡不改压缩比例，主机仍在提交前逐步校验真实预算。

在「预算微调」二级页顶部有「小挡输出规则」开关。**开启＝新版·按比例（缺失偏好时默认）**，关闭＝旧版·上限优先。选择是全局偏好，跨重开／插件重载保留，影响此后所有模型点挡位的结果；一级菜单和底栏不出现该开关。

| 模式 | 小挡规则 | `P=384K`、1M 模型、原生压缩能容纳摘要时（旧验收环境为 80%） |
| --- | --- | --- |
| 新版·按比例 | 计算 `P × 挡位比例`（轻量 25%、均衡 50%），从高到低选不超过目标且合法的常用预设 `256K、128K、64K、32K`；若预设超过 `F` 则继续向下取能装入预算的最大预设 | 最大 **384K**／均衡 **128K**（192K 向下）／轻量 **64K**（96K 向下） |
| 旧版·上限优先 | 在 `min(P,F)` 下从高到低选最大常用预设；`P` 或预算低于全部预设时取合法且不超过上限的最大整千值 | 最大 **384K**／均衡 **256K**／轻量 **128K** |

新版更多映射（预算足够时）：`P=256K → 256/128/64K`、`P=128K → 128/64/32K`、`P=300K → 300/128/64K`、`P=512K → 512/256/128K`。若 `P≥32K` 但比例目标低于最小常用预设 32K，使用 32K（须合法可行且不高于 P），如 `P=64K → 64/32/32K`、`P=40K → 40/32/32K`。`P<32K` 已低于常用预设范围，保持 P 不动、不抬高、不生成自动记忆；若原值已不满足目标窗口预算，该挡仍不可达。旧版保留原有的低上限回退，不套用新版边界。

| 新版点击结果（旧版验收场景：`P=384K`、当时原生压缩 80%） | 实际窗口 | 配套最大输出 | 原生压缩配置 | 自动输出记忆 |
| --- | --- | --- | --- | --- |
| 轻量 | 250K | 64K | 插件从不修改 | `ceiling=384000, applied=64000`，有自动来源标记 |
| 均衡 | 500K | 128K | 插件从不修改 | `ceiling=384000, applied=128000`，有自动来源标记 |
| 最大 | 原生 1M | 原生 384K | 插件从不修改 | 删除该路由条目 |

旧版在完全相同的条件下分别得到 128K、256K、384K。`F` 由窗口、输出可编辑性及原生当前/下一套压缩规则决定；当摘要空间或保留尾不足时，目标预设会继续下探或该挡不可达。1.8.5 只读取这些原生规则，不调整压缩比例；旧版双模式实拍中的 80% 是被测时的原生值。

**切换只改规则，不自动改当前预算。** 例如旧版均衡现在是 `384K／256K`，切到新版后原生输出仍是 256K，界面不会假装已经变成 128K；自动记忆和恢复记录也原样保留。返回一级菜单后，再点一次已选中的「均衡」，主机才按新规则提交到 128K 并更新 `applied`。已选挡位只要当前输出不符合所选规则的目标（主机返回 `action` 为 `lower` 或 `raise`）就允许再次点击。自定义上下文的界面没有选中的挡位，等下一次点挡位生效。

**手动调输出优先。** 在微调页手动改最大输出后，自动输出记忆立即清除，以手动值为新上限；之后小挡按当前模式缩放它，最大挡恢复这个手动上限，不擅自升回更早的 384K。若原生输出之后被外部改动，使当前值不再等于记忆中的 `applied`，旧自动记忆不会被信任。

**旧规则记忆兼容。** 例如旧版留下的 `{ceiling:384000, applied:256000}` 仍被识别为「用户上限 384K、当前自动值 256K」。普通打开／重开只读并显示真实 256K；在新版下再次点均衡会降到 128K 并更新记录，点最大则恢复 384K。切换模式不删除记录，不需要数据迁移。

### 最大挡清理自动恢复历史

- 小挡为配套输出或降低窗口创建的恢复记录，最大挡通过原生恢复路径归还原始配置，并释放自动产生的恢复记录；微调标题旁因此出现的圆形「恢复原值」图标也随之消失。
- 已有、由用户手动调整产生的原生恢复记录（包括其他模型的手动 baseline）不被本插件的自动配对误删。最大挡不会因为一份旧记忆而覆盖手动输出上限。
- 1.8.5 实机验收恢复并保持 **1M 窗口／384K 输出**，独立自动记忆表的 `output` 为空；只读界面回读原生默认压缩策略为 **90%／headroom 32,768／触发点 900K**，插件未修改它。旧规则实拍中的 80% 属于当时历史环境。

### 底栏纯数字徽标

底栏触发按钮仍是 `AxonHub　模型名　推理等级　实际窗口　下箭头`。窗口徽标只显示当前回读的纯数字格式，如 `250K`、`500K` 或 `1M`，不带「上下文」「总」等描述、没有额外字符；可访问名称仍由按钮的 `aria-label`/`title` 提供模型、推理等级和上下文信息，不让读屏重复读出装饰徽标。

<p><img src="docs/assets/numeric-badge-500k.png" alt="2026-12-27 旧规则构建实拍：AxonHub、DeepSeek V4.1 Flash、High、纯数字 500K 徽标和下箭头" width="790"></p>

<p align="center"><sub>底栏实拍取自 2026-12-27 的旧规则构建，保留作历史记录；纯数字徽标布局沿用至最终交付，新版实拍见上方两图及<a href="docs/assets/output-rule-proportional-light.png">轻量实拍</a>。</sub></p>

### 箭头内：预算微调

点挡位右侧的独立方形 `›` 进入「预算微调」。**1.8.5 起只有两个可调滑块**：

- **小挡输出规则**：二级页顶部新增「按窗口比例缩减输出」开关；开启是「新版 · 按比例」（主题蓝），关闭是「旧版 · 上限优先」（灰色）。状态标签、公式说明、示例与作用范围随状态切换；整行支持键盘与读屏，保存中禁用，失败在原错误区显示且模式不变。它只影响之后点选的挡位，不会自动改写当前预算。
- **总上下文窗口**：保留滑块、−／＋按钮、实际 token 显示；说明为「按模型上限自适应；拖动滑块可自定义」。
- **最大输出 token**：保留原范围、可选项、保存与错误处理；它是手动调输出并清除自动记忆的入口。
- **压缩比例调节已移除**：不再显示百分比、−／＋、滑块、保存状态或 `threshold` API；其它程序写入的原生压缩配置原样保留，不重置、不迁移。
- **只读触发点估算**：总上下文窗口标题旁的帮助仍可打开，读取原生当前/新会话规则并显示预计触发点，不提供改写入口。DSH 0.4 的原生阈值公式为 `floor(min(窗口 × 比例, 窗口 − headroom))`，不再从阈值扣输出预留；摘要须有足够输出空间，默认引用模式不使用旧 `retainRatio` 限制触发点。1.8.5 的共享预算函数只读镜像这些规则，遇到未知或畸形原生策略会失败关闭。

页头「返回」或 `Esc` 回到挡位页，焦点管理、只读帮助浮层、停止半秒后保存、圆形「恢复原值」以及错误回读仍保留。手动上下文与输出写入同样经主机预算校验，不是前端自算后直接改原生值。

## 独立持久记忆与数据边界

| 项目 | 本分支 |
| --- | --- |
| npm 包名、挂载 id | `@onesnowmen/dsh-smoother-gears`、`dsh-smoother-gears` |
| 公开版本 | npm `latest=1.8.6`。GPL-3.0-only；`1.8.3` 是首个公开稳定版，历史 `1.8.2-local.1` 从未作为 npm 包发布 |
| DSH 兼容范围 | `>=0.4.0-rc.1 <0.5.0-0`；真实窗口验收于 `0.4.0-rc.1` |
| 主机 API | `/api/dsh-smoother-gears` |
| 客户端命名空间 | `dsh-smoother-gears-model`、`dsh-smoother-gears-resize`、`dsh-smoother-gears-image` |
| 独立存储域 | `dsh_smoother_gears_preferences` v2（`compatibleVersions: [1]`）、`dsh_smoother_gears_favorites` v1、**`dsh_smoother_gears_gear_memory` v1**、**`dsh_smoother_gears_output_pairing` v1** |

- 自动配套记忆位于自己的 `dsh_smoother_gears_gear_memory` 域、表 `output`；每路由的键是 `JSON.stringify([provider, model])`，值是 `{ ceiling, applied, baselineGenerated }`：`ceiling` 是用户原上限，`applied` 是本插件上次实际设置的原生输出，`baselineGenerated: true` 表示恢复记录由自动配套创建。它是 DSH 原生模型预算的辅助说明，不把挡位名、推理等级或团队偏好混进来。
- 例：新版点均衡后该域的表保存 `["AxonHub","deepseek-v4-flash"] → {ceiling:384000, applied:128000, baselineGenerated:true}`；旧版对应 `applied:256000`，两者用相同结构。原生输出上限和上下文是另外配置；恢复信息另由本插件自己的 `dsh_smoother_gears_preferences` `baseline` 表记录原生 journal。没有读取或迁移原版插件的私有存储，也不改主程序的推理记忆。
- 小挡规则开关单独保存在 `dsh_smoother_gears_output_pairing` v1 的 `preference` 表，键 `default`，值为 `proportional` 或 `legacy`。DSH 的存储单元不允许向既有 v2 单元追加表，所以它是本插件自己的第四个独立域，而不是写进现有偏好或原生预算；缺失时按 `proportional`。偏好写入失败不改模式、不触碰原生预算；切换模式本身只写这一条全局偏好，不清自动记忆、不移动 baseline、不写原生字段。
- 本分支没有修改上游源码、也没有读取或迁移原版 `@ddraveller/smoother-dsh` 的私有存储；它从自己的独立存储域开始。不要为迁移而读取原版私有存储，原版与本插件可以各自使用自己的数据。
- `@onesnowmen/dsh-smoother-gears@1.8.3` 是第一个可公开安装的 npm 版本。维护者本机可以保留目录链接做开发，但那不是公开用户的安装方式；公开安装来自 npm 归档中的预构建 `dist/`。

## 写入顺序、失败保护与边界

- 主机将挡位、上下文、输出及模式偏好写入按顺序排队；读请求不入写队列，也不写存储。1.8.5 不再有压缩比例写入分支，运行时只读原生压缩策略，不修改原生预设声明。挡位在同一事务内先读实时路由、预算和当前模式，再提交原生字段、处理自身恢复记录及自动记忆。降低输出时先降输出合法、再降窗口；升挡时先升窗口、再升输出；最大挡需要恢复时走原生恢复路径。模式偏好自身只写独立设置域，不改原生预算。
- 原生字段写入前就登记补偿。任一步失败或返回错误但实际已落盘，都逆序检查、恢复原生值、恢复或删除精确的恢复记录与旧记忆。普通失败不保留半套预算，主机报 `DeepSeek Harness could not apply the context gear. No budget change was kept.`（界面加本地化的失败前缀）；若连补偿也不完整，会记录警告并明确提示 `Reload the model settings.`，而不是伪称已完全回滚。
- **活动生成保护**：点击挡位时，如果当前会话的 agent 仍为 `running`，取当前响应冻结的 `requestHeader.config.maxTokens`。当其大于目标窗口时，在任何写入之前以 409 拒绝。2026-12-27 旧规则构建的实机生成中冻结预留 384K，点轻量 250K 被拒绝且存储时间戳、内容均未变；均衡目标 500K ≥ 384K 则允许，升挡和恢复到最大始终不受该条件阻挡。界面上的「运行中／正在调用工具」不等于必然拒绝，是否命中取决于当时的冻结请求值；2026-12-29 双模式功能验收构建的轻量真实成功写入见下节。空闲后可以正常点更小挡。
- 这是保存入口的**写前检查与补偿，不是覆盖整个异步生命周期的容量锁**。DSH 原生在每一步冻结输出预留；状态检查是最佳努力，不能承诺与 DSH 切换/维护状态并发时绝对无竞态。该保护针对挡位提交，手动微调仍走原生滑块校验；若遇到并发异常或补偿不完整，按界面提示等待/停止当前响应后重试或重新加载，不要反复强制写低窗口。已针对问题机理加固，但不声称修改了 DSH 主程序或彻底消除了主程序自身的所有竞态。

## 构建、测试与维护

```sh
node bundle.mjs
node --test --test-isolation=none
```

- `bundle.mjs` 用 esbuild 生成交付的 [dist/client.js](dist/client.js) 与 [dist/host.js](dist/host.js)；`node_modules` 只是开发依赖，不是运行交付内容。
- Windows 下 Node 默认多进程测试隔离可能受权限限制，所以用 `--test-isolation=none`；两个 npm script 已是这套命令。本地运行环境若未把 Node 放上 PATH，可用本机 runtime 的绝对路径调用同一命令。
- 纯挡位/输出推导与不可用原因分类在 [context-gears.js](modules/composer-sliders/context-gears.js)，含两套输出规则、可重选挡位判定与精确恢复边界；主机事务在 [index.js](modules/composer-sliders/index.js)；只读原生压缩策略在 [compaction-policy.js](modules/composer-sliders/compaction-policy.js)，共享阈值/摘要空间计算在 [compaction-threshold.js](modules/composer-sliders/compaction-threshold.js)；K/M 紧凑格式在 [token-format.js](modules/composer-sliders/token-format.js)；界面及保存调度在 [client.js](modules/composer-sliders/client.js)。当前 1.8.6 候选自动化共 **140 项通过、0 失败、0 跳过**：压缩阈值 6、只读策略 6、挡位纯规则 16、上下文微调 22、预算事务 23、收藏 6、偏好/主机 9、徽标格式 2、清单 2、图片编辑/事务 44、输入框高度 4。没有浏览器 DOM 自动化组件测试，界面表现以真实窗口验收记录为准。
- 1.8.5 的 `engines.dsh` 为 **`>=0.4.0-rc.1 <0.5.0-0`**，依据实际运行的 DSH `0.4.0-rc.1` 确定下限并允许同一 0.4 系列后续版本；只在 rc.1 上做了真实窗口验收，不声称已逐个测试 rc.2、未来 0.4 补丁或 0.3。DSH 0.3 继续用 1.8.4。
- 公开用户无需构建。维护者从当前公开标签 `v1.8.6` 获取对应源码，安装锁文件中的开发依赖后运行上述命令；npm 归档同时携带 `dist/`、构建脚本与模块源码，方便核对和履行 GPL 源码提供义务。修改源码后必须重建并提交最终 `dist/`，再发布新的补丁版本；不要覆盖已发布版本。正式版本由 GitHub Actions 的 `publish.yml` 在受保护环境审批后经 npm Trusted Publishing（OIDC）发布，维护说明记录配置与验收证据。

## 1.8.6 发布与验收：K/M 显示统一与「不可用」说明（2027-01-01，DSH 0.4.0-rc.1）

> **状态**：已由 GitHub Actions OIDC 发布并在本机传播验证；desktop 最终安装公开 registry `1.8.6`。下面四张截图取自发布前真实加载的同字节候选 tarball，在线副本已与匿名下载归档逐文件核对一致。

- **统一紧凑显示，不使用约等号**：底栏徽标、菜单标题、三挡、滑杆读数统一用 K/M。`1,000,000／1,048,000／1,048,576 → 1M`，`1,500,000 → 1.5M`，`524,000 → 524K`，`262,000 → 262K`，`900,000 → 900K`，`65,536 → 66K`，`999,500 → 1M`，`1–999 → <1K`，无效数为 `—`。四舍五入仅用于显示，挡位选择、原生写入和存储仍用原始整数；只读公式、恢复原值说明与错误信息继续使用精确整数，悬停和读屏同时提供精确值（如「1M（1,048,576 tokens）」）。
- **Kimi K3.2 Flash 不可用原因**：主机返回 `context.canEdit=false`、`output.canEdit=true`、`unavailableReason=outputFillsWindow`。菜单显示两行说明「最大输出占满了窗口／先调低最大输出，三挡即可恢复可用」，右侧箭头 `aria-label` 为「微调最大输出以启用三挡」；微调页只显示上下文原因，不显示冲突的「拖动滑块可自定义」，输出滑杆保持可调并给出保存后返回的引导。[一级页实拍](docs/assets/unavailable-output-fills-window.png)、[微调页实拍](docs/assets/unavailable-output-fills-window-tune.png)。
- **原因细分**：`compactionUnsupported` 对未知/畸形原生策略失败关闭；`sessionReservationFillsWindow` 对显式会话固定预留不给无效的调低输出建议；`outputFillsWindowReadonly` 说明输出不可在此调整；`noFeasibleBudget` 只给通用检查建议，不承诺降输出有效。正常可用时 `unavailableReason=null`。该字段只加在读取响应，不写存储。
- **真实窗口结果**：DeepSeek V4.1 Flash 1214／High 的原生 1M 在底栏显示 `1M`，读屏值 `1M (1,000,000 个 token)`；切到 Kimi 只读核对标题、底栏 `1M`，实际 tooltip/读屏为 `1M (1,048,576 个 token)`，并核对一级页原因、箭头名称、微调页原因及输出滑杆。再切到 Hy4.1 flash 最大挡：标题、三挡与底栏均为 `1M`，原始值仍为 `1,048,576`（最大挡目标 `1,048,000` 的悬停说明保留精确值）。点击「均衡 524K」后实际原生写入使标题/均衡挡/底栏均为 `524K`（精确 524,000），随后点击「最大 1M」恢复原生窗口与输出；三个存储文件 SHA-256 与候选验收前完全一致（preferences `c8766e7f…`、memory `3a7341b4…`、pairing `737e80cc…`）。实拍：[最大挡](docs/assets/unified-km-max.png)、[均衡挡](docs/assets/unified-km-balanced.png)。
- **自动化与产物**：修复过程中发现上下文禁用时仍显示通用拖动说明，已改为仅显示原因并重建复核。全套 **140 项通过、0 失败、0 跳过**；新增 Kimi 同形夹具验证初始不可用、不写原生，只降输出到 256K 后三挡恢复可达且窗口不变，并新增显式会话预留原因测试。1.8.6 候选 `node bundle.mjs` 两次确定性产物：[dist/host.js](dist/host.js) **808,362 字节**（SHA-256 `0115e7bd1bc825ba06149e02c9be7f620291b8accb6e5b5e5dc6c904032171de`），[dist/client.js](dist/client.js) **230,943 字节**（SHA-256 `cc7c3f97f641ac08c9b8c9e5f22b4e08e06ce9ccd866eaabe8ce12cc3500a011`）。模型最终恢复为 DeepSeek V4.1 Flash 1214／High，候选验收后曾恢复 registry `1.8.5`，正式发布后已由插件管理器在线更新并最终保持 registry `1.8.6`，临时候选目录清理。**最终在线复核（2026-12-31 17:09–17:12 UTC）**：标签 `v1.8.6`→提交 `80e13b4e030f5d4b3fe1dd02b82a2c9d458b4460`；工作流 [53005082465](https://github.com/MineQA/dsh-smoother-gears/actions/runs/53005082465) 的 Verify 与经 `MineQA` 在 `npm-release` 批准后的 Publish 均成功。npm `latest=1.8.6`，发布时间 `2026-12-31T17:11:53.662Z`，发布者 GitHub Actions OIDC；归档 **1,146,858 字节、65 文件**，SHA-256 `9fc5b2d0a86484a515ba5b282203cccd9d76ca0635c913be18cacae0789f7fea`、SHA-1 `7067f33d74d876f488b2636b5d88447b8da513f4` 与 SHA-512 integrity 全部匹配；attestations 为 publish v0.1 与 SLSA provenance v1（workflow `MineQA/dsh-smoother-gears/.github/workflows/publish.yml`、`refs/tags/v1.8.6`、GitHub hosted builder）。desktop 依赖精确 `"1.8.6"`，安装目录与匿名归档解包 `diff -qr` 无差异，最终真实窗口显示原生 1M／High 与统一 `1M`，三个存储文件哈希未变。
- **截图来源**：四张均为真实 CUA 规范化窗口 `WEBP 2000×1260` 的无标注、无调色裁剪。Kimi 一级页原始截图 SHA-256 `81dc0392…79ce0ee`，裁剪 `(866,849,1276,1157)` → `410×308 RGB`；微调页原始 `f75d2ed4…f090294`，裁剪 `(866,697,1276,1157)` → `410×460 RGB`。Hy4 最大挡原始 `c7cd44b0…6e1bc9`、均衡挡原始 `a94bf652…40625b`，均裁剪 `(866,884,1276,1235)` → `410×351 RGB`（同时保留下方聊天框徽标）。旧含 `1048K`／带逗号底栏的截图属于1.8.5及更早版本历史。

## 1.8.5 兼容验收（2026-12-31，DSH 0.4.0-rc.1 真实窗口）

- **版本来源**：实际运行版本由 Host Runtime 与安装包共同核对为 `0.4.0-rc.1`。官方 npm registry 的 `latest/next` 已是 `0.4.0-rc.2`（另有 `alpha=0.4.1-alpha.1`）；官方 GitHub Release 显示 rc.2 相对 rc.1 只有新建文件权限 0644 与已结束/手动停止轮次的分叉按钮修复，无新的压缩或本插件接口变化。本次没有升级本机 DSH，也没有声称已在 rc.2 或 0.4.1-alpha 上实跑。
- **迁移与自动化**：按安装版 `@deepseek-ai/dsh-compaction-basic` 0.4 源码只读对齐阈值、摘要空间与 retention 规则；完全删除压缩比例选项、滑块、`setCompaction` 与主机 `threshold` 写请求。最终源码 `node bundle.mjs` 两次确定性生成 [dist/host.js](dist/host.js) **807,369 字节**（SHA-256 `2466844772421470bebe33e5227c1b91c0e3857528fb2f7c8594486cb66de51d`）与 [dist/client.js](dist/client.js) **224,883 字节**（SHA-256 `9e498847a4c32c8bac2d72ec6c875906887a0822ca02be934b6d51ed12e7aae3`）。构建显式保留词法 `node_modules` 路径，使本机 pnpm 符号链接布局与发布 CI 的 `npm ci` 扁平布局产出同样注释/符号名称；首次 Windows—pnpm 产物因 `.pnpm` 真实路径泄漏被托管 CI 可复现闸门拒绝，修正后重新构建，未绕过校验。全套 **136 项通过、0 失败、0 跳过**；新增原生 0.4 摘要可行性限制挡位/微调、未知策略失败关闭、`threshold` 请求返回 400 且不写原生、压缩输出不参与默认触发点、引用模式与保留尾区别等回归。
- **真实加载**：先在本机关闭包管理器外备份 profile 元数据，再用受支持的插件管理器安装构建出的 1.8.5 候选 tarball；结果 `changed: true`、`application: applied`，依赖由 registry 1.8.4 更新为候选 1.8.5，安装副本两份 `dist` 的 SHA-256 与本地产物一致。没有手改 profile 依赖清单或 registry 副本。
- **在线发布**：维护提交 `d34119c` 推送后，首次托管 CI 的严格可复现闸门与更新后的归档清单检查先后拦住了 Windows/pnpm 路径差异和少算的新截图；分别以 `e787e06`（词法 `node_modules` 路径）与 `718fbd9`（61 项归档）修正，未放宽对应校验。最终 `main` CI [52804023477](https://github.com/MineQA/dsh-smoother-gears/actions/runs/52804023477) 成功；附注标签 `v1.8.5` 指向 `718fbd938c3e472797d14b3a3e9a4c81b11e1bb4`，触发 [Publish 52804364984](https://github.com/MineQA/dsh-smoother-gears/actions/runs/52804364984)。Verify job 成功，经 `MineQA` 在 `npm-release` 批准后 Publish job 成功。传播后匿名 registry 查询 `latest=1.8.5`，发布者 `GitHub Actions <npm-oidc-no-reply@github.com>`、`gitHead=718fbd9…`；归档 890,715 字节、61 文件（unpacked 2,128,637 字节），匿名下载 SHA-256 `fca026ae8d3d65378c776fe085aa01f6b880b2ad7b5d8e73bd06dcc5c75098f3`，SHA-1 `63680975ef9e94e556d30fed321e406f00f65139` 与 `sha512-AFz3qoh08zE0RK6TowM/r8rxRFt2Bxi+fw407GQ7Id9MIU0OZHtOdUmrkBd0beyQaC52GVcNzVnZZ4yLRXXu1g==` 均与 registry 一致。归档 `dist` 两份哈希与上条 CI/本地构建相同；解码 attestations 得到 publish v0.1 与 SLSA provenance v1，workflow 为 `MineQA/dsh-smoother-gears/.github/workflows/publish.yml`、ref `refs/tags/v1.8.5`、builder 为 GitHub hosted runner。
- **最终在线安装**：经受支持插件管理器移除临时候选 tarball，再安装 registry `@onesnowmen/dsh-smoother-gears@1.8.5`，结果 `changed: true`、`application: applied`；desktop profile 依赖已是精确 `"1.8.5"`，不是 `file:`/`link:`。安装目录与匿名下载解包的 61 文件逐文件无差异，安装 `dist/host.js`、`dist/client.js` 哈希与上面的最终产物一致。重新在真实 DSH 0.4.0-rc.1 窗口打开最终在线副本：菜单仍为轻量250K／均衡500K／最大1M且High、最大选中；微调仍只有输出规则、上下文与输出，截图与候选字节完全相同。最终三个存储文件 SHA-256 仍未变。外部临时候选目录已清理。
- **真实界面**：DSH 0.4.0-rc.1 下模型菜单正常列出轻量 **250K**、均衡 **500K**、最大 **1M**，当前最大选中、High，选中态仍与推理等级同为蓝字浅蓝底无描边。进入「预算微调」实拍见顶部 [dsh-0.4-readonly-budget.png](docs/assets/dsh-0.4-readonly-budget.png)：小挡输出规则蓝色新版开启，总上下文窗口 **1M**，最大输出 token **384K**，只有这两个滑块；旧压缩比例行、百分比、加减按钮均不存在。点开总上下文只读帮助，真实可访问文本为 `⌊min(1,000,000 × 90%, 1,000,000 − 32,768)⌋ = 900,000 个 token` 与「当前配置在约 900K 总输入时触发压缩」；界面已使用新默认 **90%／32,768**，不再显示旧 80%／65,536，也没有旧公式的输出预留项。
- **只读与边界**：本轮真实窗口只做打开菜单/微调/只读帮助，不点击挡位、输出、压缩或保存。操作前后三个存储文件 SHA-256 完全一致（preferences `848ed612…30124`、gear_memory `3a7341b4…7d8e`、output_pairing `737e80cc…dcb`），原生压缩配置也未被插件写入。写路径的合法性、拒绝未知原生形态、只读接口与失败补偿由上述自动化覆盖；真实0.4窗口的真实预算写入没有在本轮另行冒称通过。
- **截图来源**：CUA 在真实窗口返回的规范化截图 `WEBP 2000×1227 RGBA`（SHA-256 `96e2b70845019cc6c01e0785d06924f0f3b7c3a7bc049ba36abafe3773496167`），仅裁剪 `(858,670,1285,1129)` → `427×459 RGB PNG`，不调色、不缩放、不重绘；截图中不含任何人工标注。

## 历史功能验收：0.3.0-rc.3（2026-12-29，旧版三滑块界面）

- **功能验收构建与自动化**：功能验收源码经 `node bundle.mjs` 生成 `dist/host.js` 808,084 字节（SHA-256 `483b39592e01a6b695bbbffb35876af975a3e46a0f3bd63d4877e628e32ff386`）和当时的 `dist/client.js` 226,991 字节（SHA-256 `05f4b0984727d1ad400991202f78498496174c1f4e48ba194bab33f1ca0e4b93`）；该轮全套 **136 项通过、0 失败、0 跳过**（纯挡位规则 14、预算事务 19）。经 DSH 插件管理器真实停用再启用本包（两次均 `application: applied`）加载当时产物，下面的功能窗口、截图和存储均来自该构建。其后仅修订挡位选中态 CSS 并重建，当前交付的客户端哈希见本节末尾的样式修订记录。界面只裁剪本机窗口真实截图，没有调色、缩放或重绘；这些是 `1.8.2-local.1` 开发构建的历史验收证据，不冒充 `1.8.3` 发布后重新进行的实机验收。
- **新版默认态与实拍**：新成品界面默认显示主题蓝的「新版 · 按比例 ON」，均衡成功写入实际窗口 **500K／输出 128K／压缩 80%**，底栏回读 **500K**。磁盘自动记忆为 `{ceiling:384000, applied:128000, baselineGenerated:true}`，偏好中原生自动 baseline 的输出 `lastApplied:128000`。实拍 [output-rule-proportional.png](docs/assets/output-rule-proportional.png)。
- **切到旧版只写偏好**：在已保存的均衡 500K／128K／80% 上点击二级页开关，界面先显示「保存中」且控件禁用，完成后为灰色「旧版 · 上限优先 OFF」及对应公式说明，预算读数完全不变。读盘见独立域 `dsh_smoother_gears_output_pairing` v1 的 `preference.default` 首次写为 `legacy`；原生偏好和自动记忆文件修改时间仍为切换前，内容仍是窗口 500K／输出 128K、`applied:128000`。实拍 [output-rule-legacy.png](docs/assets/output-rule-legacy.png)。
- **旧版下重选已选均衡会向上调配套输出**：返回一级菜单，均衡仍选中；再次点击它后实际保存输出 **256K**，窗口保持 500K、压缩保持 80%。微调回读为旧版灰 OFF **500K／256K／80%**；存储的自动记忆变为 `{ceiling:384000, applied:256000, baselineGenerated:true}`，原生自动 baseline 输出 `lastApplied:256000`，`pairing` 仍为 `legacy`。这验证了重提交不只是「再降一次」：同一已选挡位也可按另一套规则把输出升到目标。
- **旧版偏好经真实重载保留**：在 500K／256K／80% 状态停用再启用本包，均 `application: applied`。重开后底栏仍为 **500K**，一级菜单仍选均衡，进入二级页仍是灰色旧版 OFF **500K／256K／80%**，不是回到默认新版。
- **切回新版只改规则，重选才重算**：再打开开关，确认完成后主题蓝 ON、示例切换为新版；此时二级页三个读数仍是 **500K／256K／80%**，并未冒充已变 128K。读盘确认 `pairing` 改为 `proportional`，而自动记忆与原生偏好仍是切换前的 `applied:256000`（两文件时间戳未变）。随后回一级菜单再次点击已选均衡，主机才按新版向下提交：自动记忆为 `{ceiling:384000, applied:128000, baselineGenerated:true}`、原生输出 baseline `lastApplied:128000`、窗口仍 500K／压缩仍 80%，`pairing` 保持 `proportional`。
- **新版轻量实机成功**：保持新版，点击「轻量」后真实保存为 **250K 窗口／64K 输出／80% 压缩**，一级菜单轻量选中，右侧上下文读数与底栏均回读 **250K**。自动记忆此时为 `{ceiling:384000, applied:64000, baselineGenerated:true}`；偏好新增该路由输出与上下文的自动 baseline，分别为 `lastApplied:64000` 和 `lastApplied:250000`，原生原值记录仍保留上限 384K／1M，推理 `high` 保留。实拍 [output-rule-proportional-light.png](docs/assets/output-rule-proportional-light.png)。点击时界面仍显示正在运行／调用工具，本次主机确实接受并落盘；不能仅凭运行中标签推断 409 条件，真正冻结预留大于目标窗口的拒绝由自动化覆盖。
- **恢复原生并最终重载**：一级菜单点击「最大」后，三挡中最大选中，标题、右侧读数与底栏均回读 **1M**；进入二级页为蓝色新版 ON **1M／384K／80%**，自动恢复图标消失。读盘确认 `dsh_smoother_gears_gear_memory.output` 为 `{}`，偏好 `baseline` 只剩既有的 `["AxonHub","hy4-flash"]` 手动记录（`533000／lastApplied 266000／restoreFromBase:false`），本轮自动生成的窗口与输出恢复记录均已释放；effort `high`、fast `{}`、team `default:false` 保留。随后再次真实停用→启用功能验收构建（均 `applied`），重开后仍是原生 **1M／384K／80%**，二级页蓝色新版 ON，`pairing` 保持 `proportional`；恢复截图由这次重载后的真实窗口取得：[output-rule-restored.png](docs/assets/output-rule-restored.png)。验收结束插件为启用状态。
- **边界如实说明**：本轮在功能验收构建上真实操作并核对了读取/保存中间禁用态、两模式切换与偏好持久、已选挡位在两种规则下的重算、轻量成功下降、最大恢复及插件重载；没有对整个桌面进程退出重开、强制落盘异常后的界面回滚、空闲时手动拖动输出/上下文、或 600K 等其它模型逐个做鼠标回归，这些路径分别由自动化事务/重开测试覆盖或不冒称实机通过。历史旧规则实拍 [context-gears.png](docs/assets/context-gears.png)、[budget-fine-tune.png](docs/assets/budget-fine-tune.png)、[guard-running.png](docs/assets/guard-running.png) 保留在下方记录，不作为最终版开关截图。

- **选中态样式修订（2026-12-30）**：修正选中挡位额外带蓝色描边的问题。[client.js](modules/composer-sliders/client.js) 只删除选中态（含选中 hover）的强调边框混色与已无必要的层叠定位，保留蓝字、浅蓝底和数值继承文字颜色，使选中声明与推理等级使用相同的 `business-primary／business-tertiary` 主题色；未选中挡位、分段控件中性边框、尺寸、字号和箭头均未改。重新运行 `node bundle.mjs` 后当前交付的 `dist/host.js` 仍为 808,084 字节／`483b39592e01a6b695bbbffb35876af975a3e46a0f3bd63d4877e628e32ff386`，`dist/client.js` 为 **226,844 字节**／SHA-256 **`4e41626331c2bdfde7461be25bf1b0ff890e6ec4f525a693a6d6d0f1f19457a5`**；全套自动化再次 **136 项通过、0 失败、0 跳过**。经插件管理器真实停用→启用新产物（两次均 `application: applied`），打开当前真实窗口确认模型仍为 DeepSeek V4.1 Flash 1214、High、原生 1M：选中的「最大」为蓝字、浅蓝底，已无主题蓝强调边；实测选中底色的 RGB `(228,237,253)` 与主文字 RGB `(65,118,230)` 均与下方 High 选中态一致，悬停已选「最大」时仍保持该底色且无蓝边。界面只读，不改预算或偏好；最终存储仍是原生 1M／384K／80%、自动记忆 `output:{}`、`pairing=proportional` 且原有 high／fast／team 与手动 baseline 保留。实拍 [gear-selected-style.png](docs/assets/gear-selected-style.png) 为这次重载后 `2242×1368` 原始窗口的无调色、无缩放裁剪 `(1155,894,1637,1258)` → `482×364 RGB`（原图 SHA-256 `5de189ee8bba51bc729b4e1f298d3a467b5b6d25406d7feeae2dfb8c799bb408`）。已入库的四张规则开关实拍属于二级页，不含挡位按钮，继续有效；本次是 CSS 呈现修正，不重复声称重新做了预算事务的实机写入验收。

## 历史实际验收（2026-12-27，旧规则构建）

- **构建与自动化（当时）**：该旧规则构建成功，全套 **129 项通过、0 失败、0 跳过**，其中新增预算事务文件 `gear-budget.test.js` **16 项通过**。未公开发版、未 publish；Git 只用于归档到 MineQA 的私有 GitHub 仓库，不改变本地版本 `1.8.2-local.1`。这些数字只属于当时构建，最终构建是上一节的 **136 项**。
- **实机升到更大挡**：该次构建重载后的真实窗口起初为均衡 500K（独立记忆尚记录 `ceiling 384000 / applied 256000`）。鼠标真实点击「最大」后，菜单标题与选中态变成最大 1M，底栏回读纯数字 **1M**；进入微调看到 **1M／384K／80%**，两个原生自动恢复图标均消失。读盘确认记忆表 `output` 变空，偏好 baseline 只剩无关既有模型 `hy4-flash` 的手动记录，推理 `high` 保留。该次构建实拍见 [context-gears.png](docs/assets/context-gears.png) 与 [budget-fine-tune.png](docs/assets/budget-fine-tune.png)，均为旧规则界面。
- **活动生成时降窗被挡住**：在生成仍在进行时点击「轻量」，界面红字提示当前响应仍保留 `384K` 输出，必须完成或停止后才能把窗口降到 `250K`；菜单仍选最大、标题和底栏仍为 1M，存储时间戳与内容均未变。实拍 [guard-running.png](docs/assets/guard-running.png)。
- **实机均衡配套写入**：同一生成中点击「均衡」成功，回到 **500K** 选中，底栏纯数字 **500K**；微调读回 **500K／256K／80%**，上下文与输出旁出现本轮自动恢复图标。读盘确认记忆为 `{384000,256000,baselineGenerated:true}`，原生自动 baseline 和值一致。实拍 [balanced-500k.png](docs/assets/balanced-500k.png)、底栏 [numeric-badge-500k.png](docs/assets/numeric-badge-500k.png)。
- **重载后恢复配套**：在均衡状态通过 DSH 插件管理器停用再启用本包（均 `application: applied`；这是运行中重载插件，不是整个桌面进程退出重开），新界面底栏仍回读 **500K**，打开菜单仍选均衡，微调仍为 **500K／256K／80%**，磁盘记忆仍在。另在实际点击最大后清除自动记忆并第二次恢复原生值。完整主机重建由 `gear-budget.test.js` 的 reopen 用例覆盖。
- **最终恢复并保持**：验收后停在最大挡，当前真实窗口最终为 **1M／384K／80%**、底栏 `1M`；`dsh_smoother_gears_gear_memory` 的 `output` 为空，`dsh_smoother_gears_preferences` 的 baseline 只剩 `hy4-flash` 的既有手动记录。本地包最终为启用状态；本任务未修改上游仓库，当前 profile 中也没有原版包副本。
- **未在真实 UI 冒烟的部分**：轻量档实机下降因当前生成仍在进行而被保护拒绝，其成功配套由自动化覆盖；空闲时手动拖输出/上下文、强制落盘异常后的回滚、600K 等其它模型的实际界面未逐个做鼠标回归。这些不作为已实机通过的声明。

## 许可与出处

本分支沿用上游 **GPL-3.0-only**；许可证全文见 [LICENSE](LICENSE)，图标及其他第三方声明见 [NOTICE](NOTICE) 与 [modules/chat-image-editor/NOTICE](modules/chat-image-editor/NOTICE)。公开 npm 包 `@onesnowmen/dsh-smoother-gears@1.8.6` 同时携带预构建产物、构建脚本与模块源码；对应源码标签为 [v1.8.6](https://github.com/MineQA/dsh-smoother-gears/tree/v1.8.6)。上游版本历史保留在 [CHANGELOG.md](CHANGELOG.md) 下方，本分支改动记在最上方。README 中所有界面图均为本机真实窗口的无重绘裁剪：`unavailable-output-fills-window.png`、`unavailable-output-fills-window-tune.png`、`unified-km-max.png`、`unified-km-balanced.png` 来自 DSH 0.4.0-rc.1 上真实加载的 1.8.6；`dsh-0.4-readonly-budget.png` 来自 1.8.5；其余十张保留为 DSH 0.3／历史规则证据，其中旧图仍显示已被移除的第三滑块、旧压缩默认值或未统一的数值格式；未使用上游旧版界面截图或示意图。
