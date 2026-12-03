# 书链客 Agentic BI

个人用户以邮箱和密码自助注册，无需验证码。登录后可用内部模拟数据体验，也可上传 UTF-8 CSV（单个 1 MB、15,000 行、每账号 12 个）。所有登录账号都能在「我的数据」预览、重命名、替换和删除自己上传的文件，并在输入框多选本轮分析的文件。内部模拟数据供所有登录账号只读体验。上传数据、对话和报表在 CloudBase PostgreSQL 按邮箱对应的账号 ID 分开保存。单图可嵌在回答里，多图分析打开右侧报表。

个人账号可从左侧「数据面板」浏览四个固定演示看板。快照 `data/operations-preview.json` 是 `report-engine/operations/demo_data.py` 生成的模拟经营数据的汇总，用于展示。

对话区的「上传附件」接收本轮临时截图、表格和文本，读取后清理原文件。通过「选择数据」可勾选已保存的文件，也可上传并保存 CSV。附件与所选数据可随同一条消息分析。

| 账号 | 取数范围 |
| --- | --- |
| 个人 | 内部模拟数据及本人选中的 CSV，使用个人对话和报表 |
| 商家 | 管理员分配的一家商家及指定模块 |
| 内部 | 管理员分配的一家或多家商家及指定模块 |
| 平台管理员 | 平台经营演示库、原生看板，以及账号管理 |

商家看板与 AI 使用同一个经过授权的汇总接口。当前平台经营库使用演示数据。商家分成按所属商家计算，合作来源结算属于平台看板。管理员可以查看账号配置。个人上传的数据、对话和报表只属于该账号。修改商家权限时撤销该账号的现有登录，旧权限下生成的报表也随之失效。

## 腾讯云部署

两个云托管服务均监听 `8080`，健康检查路径为 `/health`。

| 服务 | 代码分支 | 构建目录 | Dockerfile |
| --- | --- | --- | --- |
| `shulianke-bi` | `main` | `/` | `Dockerfile` |
| `shulianke-report` | `main` | `/report-engine` | `Dockerfile` |

### 网站和聊天后端

| 腾讯云环境变量 | 用途 |
| --- | --- |
| `DATA_STUDIO_PUBLIC_ORIGIN` | 网站公开 HTTPS 来源。启用云端模型与账号工作区 |
| `DATA_STUDIO_CLOUDBASE_ENV` | 已有 CloudBase PostgreSQL 的环境 ID |
| `DATA_STUDIO_CLOUDBASE_API_KEY` | 在云托管服务的环境变量中填写实际服务端 API Key。旧配置也可通过 `CLOUDBASE_APIKEY` 提供实际密钥值 |
| `DATA_STUDIO_ACCESS_DATABASE_URL` | 可选的 PostgreSQL 连接串，用于本地测试或已有直连环境 |
| `DATA_STUDIO_INITIAL_ADMIN_USER` / `DATA_STUDIO_INITIAL_ADMIN_HASH` | 可选的首位管理员邮箱与 scrypt 密码哈希，仅在管理员尚未创建时生效 |
| `DATA_STUDIO_STATE` | 本地渲染缓存。账号和个人工作区的持久化数据存于 PostgreSQL |
| `DATA_STUDIO_MODEL_URL`、`DATA_STUDIO_MODEL_PROTOCOL`、`DATA_STUDIO_MODEL_NAME` | 模型 API 地址、协议和名称 |
| `DATA_STUDIO_INTENT_MODEL` | 同一模型接口下可选的意图规划模型。卡扣 AI 的 Gemini 4 Neon 通道默认用 Gemini 4 Hydrogen 规划 |
| `DATA_STUDIO_MODEL_KEY` | 模型 API 密钥 |
| `DATA_STUDIO_DEEPSEEK_API_KEY` | 可选的 DeepSeek API 密钥。设置后，意图判断和分析均使用 DeepSeek Flash |
| `DATA_STUDIO_SUPERSET_URL`、`DATA_STUDIO_SUPERSET_PUBLIC_URL` | 报表服务访问地址和浏览器嵌入来源 |
| `DATA_STUDIO_SUPERSET_MCP_URL` | 报表服务的 MCP 地址，路径为 `/mcp` |
| `DATA_STUDIO_SUPERSET_MCP_JWT_SECRET` | 报表查询签名密钥 |
| `DATA_STUDIO_DAILY_TURNS` | 单实例每日分析次数。实例重建后重新计数 |

测试用户名和密码登录格式为邮箱和至少 12 个字符的密码。初始化平台管理员时生成 16 字节随机盐，保存小写十六进制的 `salt:scrypt(password, salt, 64).hex`。使用独立、未注册的邮箱作为初始管理员标识。首次登陆后在「账号设置」修改密码，再移除两个初始化变量。自助注册始终创建个人账号，邮箱只作为登录标识。

数据库服务端接口使用独立 `shulianke_bi` schema。注册、数据上传和 AI 查询经网站后端，浏览器只有应用会话 Cookie。上传数据的查询结果会随提问发送给配置的模型服务。旧 demo 的匿名报表文件不迁入个人工作区。

登录版使用 PostgreSQL 在网站实例之间共享 AI 排队状态。全站同时运行两项分析，另有八个等候位。工作台轮询排位并在轮到时启动分析。浏览器取消时释放等候位，失联的排队和运行凭证会到期。登录及直接打开看板使用各自的接口。

### 报表引擎

`DATA_STUDIO_PUBLIC_ORIGIN` 与网站使用同一个值。`SUPERSET_MCP_JWT_SECRET` 与网站的 `DATA_STUDIO_SUPERSET_MCP_JWT_SECRET` 使用同一密钥。`SUPERSET_SECRET_KEY` 为报表引擎独立密钥。密钥通过腾讯云环境变量注入。报表引擎的浏览器查询由网站的管理员会话代理；引擎直连只开放健康检查和已有签名鉴权的 MCP。

报表引擎在构建时生成经营和渠道演示数据，启动时创建固定看板。`workspace-report/public-atlas.duckdb` 只包含经营大脑默认图鉴使用的两张公开教学数据表。元数据库默认使用 SQLite，可通过 `SUPERSET_DATABASE_URI` 连接托管 PostgreSQL。

## 更新

网站、聊天后端和默认报表页面代码在仓库根目录。数据口径、固定看板及其展示资源在 `report-engine`。

每次更新前在项目目录执行 `git pull --ff-only origin main`。修改并测试后提交变更，再执行 `git push origin main`。两个云托管服务各自从 `main` 构建，可以在对应服务的「部署版本」里查看进度、流量比例和构建日志。

发布后验证网站与报表引擎的 `/health`，以及网站的 `/health/access`。用两个独立账号核对个人数据与报表访问权限，再用管理员账户核对原生看板。入口为 [当前公开入口](https://shulianke-bi-357197-5-1341502633.sh.run.tcloudbase.com/)。

## 栏目授权与 MCP

管理员在「权限设置」中为账号勾选各模块的指标和查看维度，并决定是否允许开通 MCP。已有商家账号沿用原绑定。管理员可在各模块中按商家勾选该商家的商品，也可授权该商家全部商品。站内查询与 MCP 在汇总前应用同一商家和商品组合。仅授权分成结算里的具体售卖商品时，提供对应销售数据。带指定栏目权限的账号在网站和 AI 对话中均按授权范围查询。

获准账号进入「账号设置 → MCP 接入」，为每个客户端选择栏目并生成独立 Key。Key 明文仅在创建时显示。服务端在每次请求取 Key 范围与账号当前授权的交集。撤销 Key、停用账号或关闭 MCP 会使对应凭证失效。

- URL 为站点地址加 `/mcp`，传输使用 Streamable HTTP。
- 客户端通过 `Authorization: Bearer <Key>` 认证。Codex 可使用 `codex mcp add shulianke_bi --url <MCP_URL> --bearer-token-env-var BOOKLN_BI_KEY`，在启动 Codex 的环境里提供该变量。
- `list_data` 返回当前可查询的模块和栏目。 `query_data` 查询聚合经营数据，支持日期范围与授权维度。当前数据源是经营演示库。
