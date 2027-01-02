---
title: 运营
description: 日常运行Publira安装实例，从添加租户、管理谁可以登录，到配置它所依赖的服务。
published: 2026-11-03
updated: 2027-01-02
source_updated: 2027-01-02
---

这些页面面向已经在提供服务的安装实例（即[部署](../2-deployments/index.md)完成后的状态）的运营人员。它们涵盖第一个租户之后的工作：添加更多租户、管理谁可以登录每个控制台、维护平台自身的账户，以及更改`publiractl setup`所配置的服务。

这些工作大多既可以通过`publiractl`命令行完成，也可以通过平台控制台完成。第一页说明如何选择，之后的每一页在两种方式都可行时都会给出两种方式。

## 本节内容

- [平台控制台与publiractl](./1-platform-console.md)：在两者之间进行选择、创建第一个运营人员，以及登录平台控制台的运营人员。
- [租户](./2-tenants.md)：创建租户、租户的域名和控制台主机、更改它们，以及暂停租户。
- [租户的工作人员](./3-tenant-staff.md)：登录租户控制台的人员、他们的角色、邀请，以及恢复失去了最后一名管理员的租户。
- [用户](./4-users.md)：所有租户的读者，以及运营人员可以对他们的账户做什么。
- [对象存储](./5-object-storage.md)：保存每张图片的存储桶、它的凭据，以及图片如何在`/images`下被转换、缓存和提供。
- [邮件](./6-email.md)：平台的SMTP账户和租户自己的SMTP账户、安装实例发送的邮件、HTML邮件，以及邮件中的链接指向何处。
- [搜索](./7-search.md)：网站的搜索引擎、从数据库迁移到OpenSearch或Elasticsearch、文本分析，以及重建索引。
- [Web Push](./8-web-push.md)：开启浏览器通知，以及用于签名通知的密钥对。
- [平台默认值与策略](./9-platform-policies.md)：每个租户继承的默认值、安全和社区限制以及保留期限，以及其中哪些租户可以更改。
- [定时任务与维护任务](./10-scheduled-jobs.md)：`publira worker`自行运行的任务、它如何在停机后补做工作以及如何重试外发的邮件、推送和缓存重新验证，以及用`publiractl job`手动运行任务。
- [监控](./11-monitoring.md)：每个进程响应的健康检查及其探测方法、值得设置告警的日志行和指标，以及开启OpenTelemetry指标和追踪。
- [保护安装实例](./12-security/index.md)：是什么让租户和凭据彼此隔离，以及每个密钥可以放在哪里。
  - [轮换密钥](./12-security/1-rotating-secrets.md)：替换加密密钥、数据库密码、签名密钥和令牌。
  - [多因素认证](./12-security/2-multi-factor-authentication.md)：要求租户工作人员和平台运营人员使用多因素认证。
  - [审计日志](./12-security/3-audit-logs.md)：平台控制台的日志和租户的日志记录什么，以及两者都不记录什么。
  - [Web应用防火墙](./12-security/4-waf.md)：要开启的托管规则，以及Publira的上传和Webhook所需的例外。
  - [速率限制](./12-security/5-rate-limits.md)：在安装实例前面应按客户端限制哪些请求，以及如何把这些限制写成WAF规则或写在您运行的代理中。

如果您还没有了解Publira是什么，请从[入门](../1-getting-started.md)开始。
