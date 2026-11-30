# 书链客 Agentic BI

经营大脑提供 AI 聊天、查数和交互报表。数据面板包含经营总览、渠道导粉、支付与 LTV、分成与结算。

## 腾讯云部署

两个云托管服务均监听 `8080`，健康检查路径为 `/health`。

| 服务 | 代码分支 | 构建目录 | Dockerfile |
| --- | --- | --- | --- |
| `shulianke-bi` | `main` | `/` | `Dockerfile` |
| `shulianke-report` | `main` | `/report-engine` | `Dockerfile` |

### 网站和聊天后端

| 腾讯云环境变量 | 用途 |
| --- | --- |
| `DATA_STUDIO_PUBLIC_ORIGIN` | 网站公开 HTTPS 来源。设置后启用免登录演示模式 |
| `DATA_STUDIO_STATE` | 报表保存目录。需要跨实例保留时应挂载持久化存储 |
| `DATA_STUDIO_MODEL_URL`、`DATA_STUDIO_MODEL_PROTOCOL`、`DATA_STUDIO_MODEL_NAME` | 模型 API 地址、协议和名称 |
| `DATA_STUDIO_MODEL_KEY` | 模型 API 密钥 |
| `DATA_STUDIO_SUPERSET_URL`、`DATA_STUDIO_SUPERSET_PUBLIC_URL` | 报表服务访问地址和浏览器嵌入来源 |
| `DATA_STUDIO_SUPERSET_MCP_URL` | 报表服务的 MCP 地址，路径为 `/mcp` |
| `DATA_STUDIO_SUPERSET_MCP_JWT_SECRET` | 报表查询签名密钥 |
| `DATA_STUDIO_DAILY_TURNS` | 单实例每日分析次数。实例重建后重新计数 |

### 报表引擎

`DATA_STUDIO_PUBLIC_ORIGIN` 与网站使用同一个值。`SUPERSET_MCP_JWT_SECRET` 与网站的 `DATA_STUDIO_SUPERSET_MCP_JWT_SECRET` 使用同一密钥。`SUPERSET_SECRET_KEY` 为报表引擎独立密钥。密钥通过腾讯云环境变量注入。

报表引擎在构建时生成经营和渠道演示数据，启动时创建固定看板。`workspace-report/public-atlas.duckdb` 只包含经营大脑默认图鉴使用的两张公开教学数据表。元数据库默认使用 SQLite，可通过 `SUPERSET_DATABASE_URI` 连接托管 PostgreSQL。

## 更新

网站、聊天后端和默认报表页面代码在仓库根目录。数据口径、固定看板及其展示资源在 `report-engine`。

每次更新前在项目目录执行 `git pull --ff-only origin main`。修改并测试后提交变更，再执行 `git push origin main`。两个云托管服务各自从 `main` 构建，可以在对应服务的「部署版本」里查看进度、流量比例和构建日志。

发布后验证 `/health`，并从网站打开数据面板和生成一次 AI 报表。演示站使用 [当前公开入口](https://shulianke-bi-357197-5-1341502633.sh.run.tcloudbase.com/)。
