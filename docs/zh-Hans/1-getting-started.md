---
title: 入门
description: Publira是什么、由谁运行，以及从哪里开始阅读。
published: 2026-11-03
updated: 2026-12-25
source_updated: 2026-12-25
---

Publira是一个供出版社以自有品牌运营的漫画销售与发行平台。出版社和编辑把从作者那里收到的作品登记为由页面图片组成的系列和章节，读者则在网页或移动应用中购买并阅读。Publira是开源软件，设计上可以运行在普通的基础设施之上，因此安装实例不会被绑定到某一家云服务商。

## 这些页面的读者

这些页面写给运行Publira安装实例的人：负责部署并保持其运行的运营人员，以及在控制台中配置网站的出版社工作人员。每个页面回答一项任务或一个问题，顺序大致与您遇到它们的先后一致。

如果您出版漫画，并且还在考虑是否用Publira运营网站，请在阅读任何安装说明之前先阅读[致出版社](./7-publishers.md)。它说明自有的网站和应用需要什么、外部运营人员可以为您做什么，以及要与对方约定什么。

如果您还在考虑是否采用Publira，请阅读[采用Publira之前的常见问题](./8-faq.md)。它回答人们最先提出的问题：许可证允许什么、谁可以运行安装实例、哪些费用会持续产生，以及更换运营人员时可以带走什么。

如果您想修改Publira本身，请从代码仓库开始。[CONTRIBUTING.md](https://github.com/publira/publira/blob/main/CONTRIBUTING.md)介绍了仓库的结构、工具链，以及拉取请求的审查方式。

如果您怀疑发现了漏洞，请按照[安全策略](https://github.com/publira/.github/blob/main/SECURITY.md)的说明私下报告，绝不要在公开的Issue中报告。其他问题请用英文在维护相应内容的GitHub仓库中提交Issue：

- Publira的行为，或这些页面的内容（任何语言）：[publira/publira](https://github.com/publira/publira/issues)。
- 文档网站如何呈现这些页面，例如导航或语言菜单：[publira/website](https://github.com/publira/website/issues)。
- 在Publira之外单独使用的库：该库自己的仓库，例如[publira/comic-viewer](https://github.com/publira/comic-viewer/issues)。

[Where to open an Issue](https://github.com/publira/publira/blob/main/CONTRIBUTING.md#where-to-open-an-issue)（英文）说明了如何区分这些情况，以及报告中应写明什么。

## Publira安装实例提供什么

一个安装实例可以服务一个或多个出版社，每个出版社称为一个租户。每个租户都会获得：

- 一个位于自有域名上的公开网站，读者在这里浏览作品目录、登录并阅读。
- 一个位于另一个主机名上的控制台，出版社的工作人员在这里管理作品、章节、读者以及网站的设置。

可选的平台控制台让运营人员可以在浏览器中管理所有租户。不使用它时，运营人员通过`publiractl`命令行管理安装实例。

## 接下来去哪里

- [部署](./2-deployments/index.md)介绍安装实例由哪些部分组成，以及如何让它投入使用。
- [运营](./3-operations/index.md)介绍安装实例投入使用后的运行：添加租户、为其工作人员授予访问权限，以及平台控制台的运营人员。
- [租户控制台](./4-console/index.md)介绍出版社工作人员用来运营网站的控制台，首先是[发布作品](./4-console/1-catalog/index.md)：系列、系列中的章节，以及作品所属的书系和作者。
- [移动应用](./5-mobile-app/index.md)介绍如何构建租户自己的iOS和Android应用，并在App Store和Google Play上发布。
- [参考](./6-reference.md)在您只想查一个问题时指明该看哪里：命令的标志、环境变量、API的调用或Webhook的签名。
