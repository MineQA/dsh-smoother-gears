# dsh-smoother-gears 本地维护说明

本目录是独立的本地 DSH 插件 `dsh-smoother-gears`，基于上游 `@ddraveller/smoother-dsh` v1.8.2 源码改版，**不是上游仓库，也不是 DSH 主程序源码**。修改前先读 [README.md](README.md) 的界面、预算事务与数据边界；用户需求优先。

## 边界

- 保持包名、挂载 id、客户端命名空间、API 路径和存储域独立；不要改回上游名字，也不要读取原版插件的私有存储来做迁移。
- 当前本地版本固定为 `1.8.2-local.1`、`private: true`，尚未正式发布。不要在未获要求时升版、发布、恢复上游 Trusted Publishing 流程或安装发布包。
- `LICENSE`、`NOTICE` 和 [CHANGELOG.md](CHANGELOG.md) 的上游历史保留；本分支记录加在同版本顶部并注明本地未发布。已按用户明确要求初始化 Git 并归档到 MineQA 的私有 GitHub 仓库；不要擅自强推、改写公开历史、创建发布标签或覆盖原版安装目录。`node_modules/` 不入库，`dist/`、源码、文档和 `docs/assets` 截图是有意跟踪的交付内容。
- 实际上下文、输出和压缩值仍由 DSH 原生配置保存。三挡只提交配套整数；不要把挡位名另存成模式，不要改 DSH 主体或推理/团队记忆。

## 当前实现地图

- [context-gears.js](modules/composer-sliders/context-gears.js)：纯预算推导。三挡为模型原生最大窗口的 25%／50%／100%，向下取整千；小挡从 `256K/128K/64K/32K` 取不超过用户输出上限且预算可达的最大预设，低上限不抬高，无预设取合法最大整千；最大挡恢复原上限。没有旧版按当前可编辑范围夹紧三挡的逻辑。
- [index.js](modules/composer-sliders/index.js)：主机 `gear/context/output/threshold` 串行写入，`read` 只读不入写队列。小挡先降输出后降窗口，升挡先升窗口再升输出；最大挡释放自动生成的恢复 journal。写入前登记补偿，失败逆序恢复原生值、精确的 journal 和自动记忆。活动生成保护只在 `agent.status === 'running'` 且冻结的 `requestHeader.config.maxTokens` 大于目标窗口时阻止点挡；这是写前检查，不是覆盖整个异步生命周期的容量锁，也不是主程序竞态修复。
- 独立自动记忆：`dsh_smoother_gears_gear_memory` v1 的 `output` 表，键为 `JSON.stringify([provider, model])`，值为 `{ceiling, applied, baselineGenerated}`。本插件 `dsh_smoother_gears_preferences` v2 的 `baseline` 仍保存原生恢复 journal；只清本事务自动生成的条目，不动其它路由既有手动 baseline（本机当前有无关的 `hy4-flash` 手动记录）。手动调输出会清自动记忆并以手动值为新 ceiling；普通打开、切模型、回读不写。
- [client.js](modules/composer-sliders/client.js)：三挡只展示主机证明可达的选项，保存中禁用；底栏 `.lcsl-context` 是 `aria-hidden` 的纯数字实际窗口徽标，可访问名称由按钮提供。弹层小图上方的 CUA 缩略悬浮层不属于插件界面。

## 修改与验证

- 改了 `modules/`、入口或清单后先构建再验证：`node bundle.mjs`，然后 `node --test --test-isolation=none --test-reporter=spec`。Windows 下省略 `--test-isolation=none` 可能因测试子进程权限失败；Node 不在 PATH 时用本机 runtime 绝对路径调用同一命令。
- [context-gears.test.js](modules/composer-sliders/context-gears.test.js) 覆盖纯规则、低输出上限、600K 配套与非法输入；[gear-budget.test.js](modules/composer-sliders/gear-budget.test.js) 覆盖主机真实序列化、独立记忆重开、手动优先、非整千原生值、活动冻结预留及落盘后抛错的补偿。最终验收为全套 129 项通过；改动后再以实际运行结果为准，不沿用旧数字。
- `dist/` 虽为运行产物但属于交付内容；源码改动后必须重建并确认 `dist/` 含最终规则、无旧命名空间或临时诊断输出。只改 README/CHANGELOG/AGENTS 等文档不需要重建。
- 改动界面时在真实 DSH 窗口检查布局、选中态、底栏纯数字徽标与保存后回读。运行中重载只通过当前插件管理器停用/启用本包；不要另起替代服务器。真实模型写入后必须恢复用户基线与清理自动记忆，保留无关手动 baseline；不要声称未做的实机回归，补偿失败或并发边界要如实披露。
- [docs/assets](docs/assets) 的当前截图是最终构建真实窗口的无重绘裁剪：原生恢复 1M／384K／80%、均衡重载后 500K／256K／80%、活动生成拒绝降窗、纯数字底栏。更新截图时保留真实读数，不用示意图冒充实机结果。

## 本机预览

- 当前 desktop profile 以目录链接方式**只依赖本目录**；核对时 `package.json`、锁文件均无 `@ddraveller/smoother-dsh`，`node_modules/@ddraveller` 为空，整份 `.dsh` 数据目录也没有上游包副本。不要声称原版“仍在、只是停用”；回退前先重新安装并启用上游，再停用或移除本地包。本任务不修改上游源码或原版数据。
- 只清理确认属于本任务的临时物（例如临时裁图、探针缓存、诊断备份）；不要删除 `node_modules`、`dist`、正式截图资产、真实用户存储或原版数据。

## 最终本地状态（维护速查）

- 稳定源与安装：源目录 `E:\dshTemp\dsh-smoother-gears`；desktop profile 的 `dsh-smoother-gears` 是指向该目录的目录链接。改动源码后必须重新构建，并在插件管理器停用/启用本包（不是重启整个 DSH）。
- 本机 Node：`C:\Users\OneSnowmen\.dsh\dsh-runtimes\dsh-next-primary-runtime\dependencies\node\bin\node.exe`。最终构建产物 `dist/host.js` 805,647 字节、`dist/client.js` 220,004 字节；重复构建哈希一致。
- 最终验收：全套 129 项通过、0 失败、0 跳过；其中 `gear-budget.test.js` 16 项。真实窗口最终停在 1M／384K／80%，自动记忆 `output` 为空。
- 用户存储：`C:\Users\OneSnowmen\.dsh\storages\dsh_smoother_gears_gear_memory.json` 与 `dsh_smoother_gears_preferences.json`。后者含无关的 `["AxonHub","hy4-flash"]` 手动 baseline 和 `["AxonHub","deepseek-v4-flash"]` 的 `high` 推理等级；维护测试后应恢复原值，不要清空整张表。
- 文档入口：[README.md](README.md) 面向使用与实机验收；本文件面向后续维护；[CHANGELOG.md](CHANGELOG.md) 顶部为同一未发布本地版本记录。`docs/assets` 的五张 PNG 来自最终真实窗口的无重绘裁剪。
- 已知限制：活动生成保护是挡位保存入口的写前检查与补偿，不是全异步生命周期容量锁；轻量档实机成功下降、空闲手动拖动、强制异常补偿和 600K 其它模型界面未作为实机通过声明。不得用自动测试替代这些表述。
- GitHub 归档：`origin` 为 `git@github.com:MineQA/dsh-smoother-gears.git`，私有仓库、默认分支 `main`。本仓库的本地 `core.sshCommand` 复用 `E:/dshTemp/dsh-axonhub-trace-headers/.git/github-deploy/` 的账户级 SSH 密钥与固定的 `known_hosts`；私钥在仓库外，绝不复制进工作树或提交。该部署目录若移动或权限被放宽，OpenSSH 会拒绝加载，需要修正本仓库的本地 SSH 配置；不要把密钥或 GitHub 凭据写入共享文档。
