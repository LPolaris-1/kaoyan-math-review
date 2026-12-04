# 专业课计算题：本地开发与同步

专业课计算题使用独立数据库，网页新增后先处于待同步状态。本地同步程序把内容写入指定的 Obsidian 目录并读回校验，服务器收到同一内容哈希的确认后才将其作为已同步题目展示。它不进入数学复习队列。

## 本地开发

- 使用 Node.js 22.13.0 或更高版本，在本地已安装项目依赖的工作树中运行。专业课数据库使用**绝对路径**，父目录需预先存在；新数据库必须指定一个不存在的文件名。程序会拒绝将现有无关 SQLite 文件当作专业课数据库。
- 保留既有 `REVIEW_DB_PATH` 和测试认证配置。专业课数据库必须与数学复习数据库分离，绝不能把 `PROFESSIONAL_EXERCISE_DB_PATH` 指向 `review.db`。本地测试应使用隔离目录和测试数据，不要使用真实 Obsidian 库或生产数据库。
- 启动应用前，通过受保护的运行环境设置以下服务端变量。`PROFESSIONAL_SYNC_OWNER` 应与网页登录后应用收到的用户身份完全一致；当前同步接口只处理这一用户的待同步题目。

| 变量 | 含义 |
| --- | --- |
| `PROFESSIONAL_EXERCISE_DB_PATH` | 独立专业课 SQLite 文件的绝对路径 |
| `PROFESSIONAL_SYNC_TOKEN` | 同步接口的独立 Bearer 凭据；与网页登录会话分离 |
| `PROFESSIONAL_SYNC_OWNER` | 允许同步的用户身份，须与网页登录身份一致 |

凭据由管理员通过受保护的环境或密钥管理方式提供，不放进源码、文档、Git、命令行参数或日志。同步客户端和服务端使用相同的同步凭据；不要将真实值粘贴到终端历史或对话中。

## 本地同步程序

本地电脑的同步进程需要下列变量：

| 变量 | 含义 |
| --- | --- |
| `PROFESSIONAL_SYNC_URL` | 网站根地址；必须是 HTTPS，或仅供本机测试的 loopback HTTP |
| `PROFESSIONAL_SYNC_TOKEN` | 与服务端同步接口一致的凭据 |
| `PROFESSIONAL_SYNC_ROOT` | 本机 Obsidian 专业课原档案目录的绝对路径 |

指定目录需预先存在、可写，并且是实际目录而非符号链接。推荐独立目录 `06-Resources/学习/考研/专业课/计算题原档案/`；不要指向数学错题目录。先用临时目录验收，不要在未核验前写入真实 Vault。使用绝对脚本路径运行，避免依赖 shell 的当前目录：

```powershell
node <项目绝对路径>\scripts\sync-professional-exercises.mjs
node <项目绝对路径>\scripts\sync-professional-exercises.mjs --watch
```

第一条执行一次；`--watch` 在进程存续期间按间隔串行重试，处理 `SIGINT` / `SIGTERM` 后停止，不会自行注册系统启动或定时任务。电脑关闭、睡眠或进程未运行时，题目保持待同步，直到进程再次运行并成功同步。是否配置开机自启需要另行明确安排和授权。

### Windows 启动包装器

`scripts/run-professional-sync.ps1` 可由当前 Windows 用户的登录启动程序调用；它本身不创建计划任务。参数 `NodePath`、`ScriptPath`、`VaultRoot` 和 `CredentialPath` 必须是绝对路径且目标已存在，`Url` 使用 HTTPS（本机测试可用 loopback HTTP）。它解密当前 Windows 用户的 DPAPI 凭据，短暂放入子进程环境，启动 Node 同步脚本的 `--watch` 模式；凭据不出现在 Node 命令行或包装器输出中。包装器等待子进程退出并返回其退出码，启动异常返回非零。示例中的路径只是格式示意，实际安装使用已核对的绝对路径：

```powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <项目绝对路径>\scripts\run-professional-sync.ps1 `
  -NodePath <Node绝对路径> -ScriptPath <项目绝对路径>\scripts\sync-professional-exercises.mjs `
  -Url <网站HTTPS根地址> -VaultRoot <Obsidian专业课原档案绝对目录> -CredentialPath <当前用户凭据文件绝对路径>
```

安装过程应在**未来运行同步程序的同一 Windows 用户账号**下，交互式地通过 `Read-Host -AsSecureString` 接收凭据，用 `ConvertFrom-SecureString` 生成当前用户 DPAPI 加密文本，并写入仅该用户及必要管理员可读取的凭据文件；不要以明文参数、日志或源码传递凭据。切换 Windows 用户、重装系统或 DPAPI 密钥不可用后，旧凭据文件可能不能解密，需要重新配置。启动包装器不负责创建或修改凭据文件、调整访问控制或注册开机任务。此处不包含真实凭据或安装命令；生产启用前应分别核验凭据文件 ACL 和同一用户下的读取权限。

同步时采用随机临时文件独占写入、磁盘同步和哈希校验，随后以不可覆盖方式发布最终文件并再次读回校验。已有文件内容相同时按幂等处理；内容不同则报冲突，绝不覆盖。文件系统若不支持安全的同目录硬链接发布，同步会失败而不降级覆盖。进程异常终止可能遗留临时文件；不要自动删除或覆盖它们，应先核实归属与恢复方案。

## Caddy 路由前提

本地同步程序使用独立 Bearer 凭据访问 `/api/professional-exercises/sync`，不携带网页登录 Cookie。现有站点若对所有路径先执行 `forward_auth`，Caddy 会在请求到达独立认证接口前拦截它。

生产配置需要在通用 `forward_auth` 分支之前，为**精确路径**配置单独的 `handle /api/professional-exercises/sync`，并直接反向代理到只监听 loopback 的应用。该接口由应用独立校验 Bearer 凭据；普通网页及其余 API 仍维持原有认证。配置示意（仅展示路由形状，不包含凭据）：

```caddyfile
handle /api/professional-exercises/sync {
    reverse_proxy 127.0.0.1:3100
}
# 保留现有 /login、/logout 及通用 forward_auth 分支。
```

示意片段不能直接替代完整 Caddyfile。实际修改前应备份并验证完整配置，核查路由顺序与认证边界；**生产 Caddy 修改和 reload 需要另行授权**。验证时检查未带或错误 Bearer 凭据被拒绝，同时确认其他受保护路径仍需要网页登录。不要在请求命令、日志或工单中记录真实 Bearer 值。

## 备份、验收与故障恢复

- 上线前分别备份数学复习数据库和独立专业课数据库。SQLite 使用一致性备份方式，例如 SQLite 的在线备份 API；数据库开启 WAL 时不能只复制主文件而忽略正在进行的写入。备份应记录时间、来源、校验结果与恢复位置，且避免纳入 Git。
- 本地先运行 `node --test tests/professional-exercises.test.mjs tests/professional-store.test.mjs tests/professional-api.test.mjs tests/sync-professional-exercises.test.mjs` 和 `npm run lint`；集成后运行 `npm run release:gate`，再核查实际浏览器中的录入、等待同步、Obsidian 写入、确认和展示。
- 断网或确认请求失败时，保持待同步记录；再次运行同步，若目标文件与待同步内容哈希一致则安全确认。若出现文件冲突，保留两侧内容并人工比对，确认来源后再处理；不要手动覆盖原档案或直接修改数据库状态。
- 401/403 先核查独立 Bearer 凭据、`PROFESSIONAL_SYNC_OWNER` 和 Caddy 路由，503 先核查服务端数据库路径与配置；不要输出凭据。对 Caddy 转发失败和接口自身拒绝应分别排查。
- 回滚前停止新增和同步写入，保留当前独立数据库与已写入的 Obsidian 原档案并完成一致性备份，再按已批准的部署流程切换旧 release。旧版本不能显示新功能；不要为了回滚删除原档案或清空数学进度。若需恢复数据库，先确认备份时间和未同步题目范围，再经授权实施恢复。
