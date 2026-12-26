---
title: 参考
description: 命令的标志、环境变量、API的调用及其认证方式，以及如何验证Webhook发送，分别应该到哪里查找。
published: 2026-12-25
source_updated: 2026-12-25
---

本页用于查找资料，写给需要查标志或环境变量的运营人员，以及需要查API调用或Webhook签名的集成开发者。请找到您的问题，然后沿链接前往给出答案的页面。如果要从头到尾完成一项任务，请改为阅读[部署](./2-deployments/index.md)、[运营](./3-operations/index.md)或[租户控制台](./4-console/index.md)。

许多链接指向GitHub上的代码仓库，其中的文件是英文的。从某个版本的文档打开这些链接时，看到的是该版本中的文件。标志、环境变量和API调用在不同版本中可能不同，因此请阅读与您的安装实例所运行版本对应的文档。

## 命令与标志

| 问题 | 在哪里查找 | 包含的内容 |
| --- | --- | --- |
| 某个`publiractl`命令做什么、接受哪些标志？ | [`publiractl`参考](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md) | 所有命令及其标志、如何向命令提供密钥，以及退出码的含义 |
| 如何运行`publiractl`，什么时候更适合使用平台控制台？ | [平台控制台与publiractl](./3-operations/1-platform-console.md#在两者之间进行选择) | 两者各自能做什么，以及`publiractl`需要的连接 |
| 如何手动运行某个定时任务？ | [`publiractl job`](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job) | 任务列表、每个任务做什么，以及各自的标志和环境变量 |
| `publira server`接受哪些标志？ | [`--role`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#serving-some-roles---role)和[`--with-worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-the-worker---with-worker) | 只提供部分API，以及在同一个进程中运行worker |
| `publira worker`接受哪些标志？ | [`--queue`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-some-queues---queue) | 只承载部分任务队列 |

## 环境变量

请先查看部署参考，其中列出了安装实例必须设置的变量。未列在其中的变量是可选的，在读取它的进程的README中说明。

| 问题 | 在哪里查找 | 包含的内容 |
| --- | --- | --- |
| 安装实例必须设置哪些变量？ | [部署参考](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables) | 每个进程的变量，以及多个进程共用的值 |
| Docker Compose安装实例读取哪些变量？ | [使用Docker Compose运行](https://github.com/publira/publira/blob/main/infra/deploy/README.md#running-it-with-docker-compose) | Compose安装实例的文件，以及`.env`中的设置 |
| `publira server`还可以设置什么？ | [`publira server`的变量](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables) | 监听地址、与各服务的连接、受信任的代理和日志 |
| `publira worker`还可以设置什么？ | [`publira worker`的变量](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables-1) | 数据库连接、队列，以及定时任务的设置 |
| Web应用或`email-renderer`还可以设置什么？ | [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md)、[`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md)、[`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md)和[`email-renderer`](https://github.com/publira/publira/blob/main/apps/email-renderer/README.md)的README | 各自读取的变量，以及变量所属的功能 |
| `image-processor`还可以设置什么？ | [`image-processor`的变量](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables) | 它的地址、日志，以及它所接受工作量的上限 |
| 哪些变量用来启用追踪和指标？ | [监控](./3-operations/11-monitoring.md) | 需要设置的内容，以及启用后每个进程上报什么 |
| 如何以文件形式向进程提供密钥？ | [以文件形式提供密钥](./3-operations/12-security/index.md#以文件形式提供密钥) | 变量的`_FILE`形式，以及为什么应优先使用它 |

## API

`publira server`在`/rpc`下提供API，一次调用就是向`/rpc/<package>.<Service>/<Method>`发送的一个`POST`。各API的定义列出了它的调用、字段和返回的错误。其中两个API可供您自己编写的软件使用：

| API | 用途 | 在哪里应答 | 定义 |
| --- | --- | --- | --- |
| 公开API，`publira.v1` | 读者所做的事：浏览作品目录、阅读、购买，以及管理自己的账户。租户的网站和移动应用会调用它 | 每个租户的域名，经过边缘 | [`proto/publira/v1/`](https://github.com/publira/publira/tree/main/proto/publira/v1) |
| 管理API，`publira.admin.v1` | 租户的工作人员在租户控制台中所做的事。出版社自己的系统可以调用API密钥允许的部分 | 仅限私有网络，因为边缘不会转发它 | [`proto/publira/admin/v1/`](https://github.com/publira/publira/tree/main/proto/publira/admin/v1) |

与它们放在一起的其他包不用于集成：

- [`publira.platform.v1`](https://github.com/publira/publira/tree/main/proto/publira/platform/v1)是运营人员的API，由平台控制台调用。要将运营人员的工作自动化，请改为运行`publiractl`。
- [`publira.email.v1`](https://github.com/publira/publira/tree/main/proto/publira/email/v1)和[`publira.image.v1`](https://github.com/publira/publira/tree/main/proto/publira/image/v1)供内部使用：Publira自身的进程通过它们相互调用。
- [`publira.types.v1`](https://github.com/publira/publira/tree/main/proto/publira/types/v1)不提供任何调用，只包含其他包共用的消息。

### 认证

调用需要携带什么取决于所用的API，一个API的凭据不会被另一个API接受：

| 集成 | 认证 | 在哪里查找 |
| --- | --- | --- |
| 出版社自己的系统，用于读取作品目录或购买记录，或更改作品目录 | 在管理API上使用租户的API密钥 | [发出请求](./4-console/10-api-keys-and-webhooks.md#发出请求) |
| 展示租户已发布作品目录的客户端 | 在公开API上无需认证。调用通过`GetTenantByDomain`针对租户域名返回的ID来指明租户 | [`domain.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/domain.proto) |
| 读者登录使用的客户端 | 在公开API上，以`Authorization: Bearer <token>`发送登录后返回的访问令牌 | [`auth.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/auth.proto)，以及服务器的[认证参考](https://github.com/publira/publira/blob/main/server/README.md#authentication-jwt-access-tokens) |

控制台的服务令牌`PUBLIRA_WEB_SERVICE_TOKEN`和`PUBLIRA_PLATFORM_SERVICE_TOKEN`不用于集成。每一个都能读取所有租户的数据，因此只有[每个密钥可以放在哪里](./3-operations/12-security/index.md#每个密钥可以放在哪里)中列出的进程才持有它们。

### 限制与兼容性

| 问题 | 在哪里查找 | 包含的内容 |
| --- | --- | --- |
| 一个客户端或一个密钥可以发出多少次调用？ | [速率限制](./3-operations/9-platform-policies.md#速率限制) | 公开API和API密钥的限制，以及运营人员如何更改它们 |
| 调用公开API的客户端在升级后还能继续工作吗？ | [已安装的应用与公开API](./2-deployments/10-releases.md#已安装的应用与公开api) | 从哪个版本起公开API只会增加，以及在此之前承诺了什么 |
| 调用管理API的系统在升级后还能继续工作吗？ | [与上一个版本的兼容性](https://github.com/publira/publira/blob/main/proto/README.md#compatibility-with-the-previous-release) | 调用或字段如何分两个版本完成替换，其中第一个版本会将旧的标记为已弃用 |
| 边缘会转发哪些路径？ | [路由](./2-deployments/4-edge/index.md#路由) | 到达`publira server`的路径，以及由边缘自行应答的路径 |

## API密钥与Webhook

两者都由租户管理员在租户控制台中创建，[API密钥与Webhook](./4-console/10-api-keys-and-webhooks.md)结合控制台的界面对它们进行了说明。

| 问题 | 在哪里查找 |
| --- | --- |
| 带有某个范围的密钥可以做什么？ | [创建密钥](./4-console/10-api-keys-and-webhooks.md#创建密钥) |
| 如何发送密钥，它的错误又是什么意思？ | [发出请求](./4-console/10-api-keys-and-webhooks.md#发出请求) |
| 哪些调用会更改作品目录，又会覆盖什么？ | [通过密钥更改作品](./4-console/10-api-keys-and-webhooks.md#通过密钥更改作品) |
| 有哪些事件，各在什么时候发送？ | [事件](./4-console/10-api-keys-and-webhooks.md#事件) |
| 一次发送的正文和请求头包含什么？ | [请求正文](./4-console/10-api-keys-and-webhooks.md#请求正文) |
| 如何确认一次发送来自Publira？ | [验证发送](./4-console/10-api-keys-and-webhooks.md#验证发送) |
| 什么时候会重试发送，如何重新发送？ | [重试与重新发送](./4-console/10-api-keys-and-webhooks.md#重试与重新发送) |
| 为什么没有任何内容发送到我自有网络中的地址？ | [发往自有网络的Webhook](./3-operations/12-security/index.md#发往自有网络的webhook) |
