---
title: 版本发布
description: 版本号告诉您什么、每种版本可以改变什么、0.x有何不同、哪些版本可以并存运行、已安装的应用能继续工作多久、哪些版本会收到修复，以及如何验证版本发布的内容。
published: 2026-11-03
updated: 2026-12-25
source_updated: 2026-12-25
---

Publira以仓库中名为`vMAJOR.MINOR.PATCH`的标签发布，从`v0.1.0`开始。每个版本都连同其发布说明一起发布在仓库的[Releases](https://github.com/publira/publira/releases)页面上，其镜像以该版本的版本号（即去掉`v`的标签）推送，没有其他标签：`v0.1.0`以`ghcr.io/publira/<name>:0.1.0`拉取。没有`latest`，也没有`0.1`，因此只有当您更改安装实例运行的版本时，它才会转到新版本。版本还以`publira-deploy-<version>.tar.gz`的形式附带[Docker Compose](./3-docker-compose.md)安装所需的文件：Compose文件、写明该版本镜像的`.env.example`，以及代理的`Caddyfile`，内容与该标签下仓库中的相同。镜像和这个归档文件都由发布它们的工作流签名，验证方法见[验证版本](#验证版本)。本页说明在升级之前，版本号能告诉您什么、哪些版本可以并存运行、读者安装的应用能继续工作多久、哪些版本会收到修复，以及如何验证您拉取的内容。

## 版本号告诉您什么

- **主版本**，例如`v2.0.0`，是每一项[破坏安装实例的变更](#破坏安装实例的变更)所在的版本。请在升级之前阅读它的说明。
- **次版本**，例如`v2.1.0`，会增加功能，并且可能带有一个由`db migrate`应用、不需要您做其他任何事的迁移。
- **补丁版本**，例如`v2.1.1`，修复它所属的次版本，除了替换镜像之外不需要您做任何事。
- **带后缀的标签**，例如`v2.0.0-rc.1`，是预发布版本，Releases页面会将其标记为预发布。它用于在正式发布之前试用某个版本，不会收到修复；为读者提供服务的安装实例请运行正式版本。

`1.0.0`之前的版本采用不同的编号方式，见[1.0.0之前](#100之前)。

## 破坏安装实例的变更

如果一个正常运行的安装实例按[升级](./8-upgrading.md)中所述的方式升级到某个版本之后无法再正常工作，造成这一结果的变更就是破坏安装实例的变更：进程无法再启动，原本提供的功能无法再使用，或者在迁移运行期间无法写入它要写入的表。这类变更会放在主版本中，包括：

- 环境变量：新增了进程必需的变量、重命名了变量，或不再读取某个变量；
- 新增数据库角色：只有在您向`db roles`传入密码之后，它才会创建该角色；
- [边缘必须做什么](./4-edge/index.md#边缘必须做什么)的变更，且安装实例已经提供的功能依赖于它；
- 安装实例之前没有运行的进程或服务，且安装实例已经提供的功能依赖于它；
- 在运行期间使繁忙的表无法写入的迁移，例如不带`CONCURRENTLY`构建的索引；
- 需要随之重建的搜索索引；
- 停用[公开API](#已安装的应用与公开api)的某个版本，读者安装的应用仍在调用它。

升级本身会处理的事项，以及只有新功能才需要的事项，都不会破坏任何东西：

- 数据库角色可以访问的范围的变更：每次升级都会运行`db roles`，它会把权限调整为新版本所定义的样子；
- 使用`CONCURRENTLY`构建的索引，以及以`NOT VALID`添加、之后再验证的约束：在构建或检查期间，两者都不会使表无法写入；
- 只有新功能使用的worker进程作业队列：worker进程在启动时会应用它自己的作业队列的迁移；
- 只有新功能才有的边缘要求，且安装实例已经提供的一切在没有它时仍能正常工作：您的边缘满足该要求之后，新功能即可使用。

仅仅对代理的[示例配置](./4-edge/1-sample-configurations.md)进行更改本身并不属于这类变更：示例配置是您为自己的边缘改写的起点，而Docker Compose安装实例会随版本一起获得其`Caddyfile`。

每一项破坏安装实例的变更都会在发布说明开头的**Upgrade notes**中列出，没有时说明中也会注明。新功能在您使用它之前要求您做的事，例如它自己的边缘要求，也会在引入它的版本的说明中列出。[阅读发布说明](./8-upgrading.md#阅读发布说明)说明了每一项该如何处理。

无论说明中写了什么，都请按[升级](./8-upgrading.md)中所述的方式升级到这样的版本：先处理迁移和角色，再处理进程。

## 两个版本并存

除预发布版本外，每个版本无论编号如何，都能与紧接其前的版本协同工作：

- 两个版本的Web应用和`publira server`可以双向相互调用。
- 较早版本的进程可以在较新版本的`db migrate`和`db roles`处理后的数据库结构和角色上继续工作。只有在上一个版本不再读取某个表、列或授权之后，一个版本才会删除或重命名它。

因此，升级到下一个版本时，安装实例可以在一次一个副本地替换进程的同时继续提供服务，而新版本新增的功能在每个进程都运行新版本后才会生效。这一保证只覆盖相邻的一个版本：在相隔更远的版本之间，请在升级前停止进程，或者一次升级一个版本。

## 已安装的应用与公开API

安装实例升级时，租户的[移动应用](../5-mobile-app/index.md)并不会随之替换。每位读者在商店提供更新时各自更新应用，有些读者从不更新，因此用较早版本构建的应用会在安装实例升级之后继续长期调用它。它们通过公开API，即`publira.v1`进行调用：租户网站在浏览器中调用的也是这个API，基于安装实例的`/rpc/publira.v1.`构建的其他任何客户端调用的也是它。

从`1.0.0`起，只要公开API仍是`publira.v1`，它就只会增加：

- **用任何`1.x`版本构建的应用，都能在之后的每个`1.x`版本上继续工作**。公开API在某个`1.x`版本中应答的内容不会从中移除：每个调用都会继续应答，每个字段都会以原有的含义继续发送，`1.x`应用发送的内容也会继续被接受。
- **被替换的内容会保留**。新的调用或字段接替其职责后，旧的仍在一旁继续工作，因此在替换之前构建的应用不需要新的也能工作。
- **新增的内容会以未知内容的形式到达较早的应用**。应用会忽略在其构建之后新增的字段，并把一组选项中新增的值读作未选择任何选项。
- **要移除任何内容，都需要在主版本中提供新版本的API**。引入`publira.v2`的主版本会在它旁边继续提供`publira.v1`，因此针对`publira.v1`构建的应用可以继续工作。停用`publira.v1`会使这些应用无法工作，因此它属于[破坏安装实例的变更](#破坏安装实例的变更)，会在更晚的主版本中进行，并写在该版本的Upgrade notes中。

这一保证只有一个方向。应用在比其构建版本更旧的安装实例上能否工作，不在保证之内：请按[移动应用](../5-mobile-app/index.md#开始之前)页面的要求，用安装实例所运行的版本构建应用，并在升级安装实例之后再发布用更新版本构建的应用。

这一保证从`1.0.0`开始。在此之前，公开API只受[两个版本并存](#两个版本并存)的保证约束，因此用`0.x`版本构建的应用可能会在安装实例前进两个版本后无法工作，读者需要更新应用才能继续使用。在那之前，请在每次升级时发布应用的新构建。

## 补丁版本

补丁版本只包含修复，并且仅限于通过替换镜像就能应用的内容：没有迁移，没有新增、重命名或不再读取的环境变量，没有数据库角色，不改变边缘必须做的事，没有安装实例之前没有运行的进程或服务，也没有需要重建的搜索索引。需要其中任何一项的修复会改为在下一个次版本中发布。

因此，它的Upgrade notes不会要求您做任何事。尽管如此，仍然请按[升级](./8-upgrading.md)中所述的方式升级到它，从备份到替换进程：数据库结构不变时这些步骤花费很少，而且万一补丁版本带有不该带的变更，备份仍然是回退的途径。

## 1.0.0之前

当主版本号为`0`时，由次版本号代替它的作用。破坏安装实例的变更放在次版本中，例如`v0.2.0`，其他所有内容（包括新功能和只做新增的迁移）都放在补丁版本中，例如`v0.2.1`。

因此`0.x`的补丁版本可能带有迁移，它的进程可能会读取该迁移新增的内容，并在没有这些内容的数据库结构上失败。仅替换镜像是不够的：请按[升级](./8-upgrading.md)中所述，在替换进程之前运行`db migrate`和`db roles`。

## 哪些版本会收到修复

只有最新的次版本会收到修复（包括安全修复），这些修复以它的补丁版本发布。当一个次版本发布后，它之前的那个次版本就不再收到修复，因此运行较早次版本的安装实例需要通过升级到最新版本来获得修复。

请通过仓库Security选项卡上的[Report a vulnerability](https://github.com/publira/publira/security/advisories/new)私下报告漏洞，而不要在公开的issue中报告。

## 跳过版本

您可以一步从任何版本升级到任何更新的版本。`db migrate`会在一次运行中应用中间每个版本的迁移，因此数据库结构不需要您做任何事。

它不会替您完成的是发布说明要求您做的事，所以请阅读从当前运行的版本之后到要升级到的版本（含）为止的每个版本的说明。其中只有主版本会列出破坏安装实例的变更，在`1.0.0`之前则是次版本；不过，增加了功能的版本也可能列出该功能要求您做的事。它们的Upgrade notes是累加的：设置它们新增的每个变量，为中间新增的每个角色向`db roles`传入密码，并把边缘必须做的事的每一项变更移植到您的边缘上。中间的某个版本也可能已经废弃了您当前运行的版本仍在读取的内容，所以在跳过版本之前，请[停止进程](./8-upgrading.md#决定是否先停止进程)。

## 验证版本

版本的每个镜像及其Docker Compose安装文件，都带有仓库的工作流在发布时生成的无密钥[Sigstore](https://www.sigstore.dev/)签名。签名记录了该工作流和版本的标签，因此不需要获取或信任任何密钥，在其他任何地方构建的镜像或归档文件都无法通过验证。验证需要[cosign](https://docs.sigstore.dev/cosign/system_config/installation/)。验证不是必需的：不做验证，`docker pull`和Compose安装也照常工作。

### 镜像

针对推送镜像的工作流验证您运行的每个镜像，其中`<version>`是版本的版本号，例如`v0.1.0`对应`0.1.0`：

```bash
cosign verify ghcr.io/publira/publira:<version> \
  --certificate-identity https://github.com/publira/publira/.github/workflows/release-images.yml@refs/tags/v<version> \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

它会列出所做的检查，然后以JSON输出签名的声明，其中`docker-manifest-digest`是签名所覆盖的镜像的摘要。如果镜像没有该工作流在该标签下所做的签名，验证就会失败。对`publiractl`、`web-storefront`和`web-admin`重复此操作；如果您运行`web-platform`、`email-renderer`和`image-processor`，也对它们重复。标签可以被重新推送，因此要运行的正是您验证过的内容，请用该摘要而不是标签来引用镜像，例如`ghcr.io/publira/publira@sha256:<digest>`。

### 证明包含的内容

每个镜像的每个平台都带有两个证明（attestation），由BuildKit在构建镜像时写入：

- **SBOM**，SPDX格式：镜像中包含的操作系统软件包、Node.js软件包和Go模块。
- **SLSA provenance**：构建镜像的提交和工作流运行、构建所用的Dockerfile及其参数，以及作为起点的基础镜像的摘要。

它们存储在镜像的平台列表中，紧挨着所描述的平台，因此该列表在`linux/amd64`和`linux/arm64`旁边各显示一个`unknown/unknown`条目。`docker pull`和容器运行时会跳过这些条目。签名覆盖该列表，而列表通过摘要指向每个证明，因此请通过`cosign verify`输出的摘要来读取它们：

```bash
docker buildx imagetools inspect ghcr.io/publira/publira@sha256:<digest> --format '{{json .SBOM}}'
docker buildx imagetools inspect ghcr.io/publira/publira@sha256:<digest> --format '{{json .Provenance}}'
```

每条命令都会输出一个JSON对象，其中`linux/amd64`和`linux/arm64`各有一个条目。

### Compose安装文件

版本在归档文件旁附带了它的签名`publira-deploy-<version>.tar.gz.sigstore.json`，由发布该版本的工作流生成。请下载这两个文件，并在解压之前验证归档文件：

```bash
curl -fsSLO https://github.com/publira/publira/releases/download/v<version>/publira-deploy-<version>.tar.gz
curl -fsSLO https://github.com/publira/publira/releases/download/v<version>/publira-deploy-<version>.tar.gz.sigstore.json
cosign verify-blob publira-deploy-<version>.tar.gz \
  --bundle publira-deploy-<version>.tar.gz.sigstore.json \
  --certificate-identity https://github.com/publira/publira/.github/workflows/release-notes.yml@refs/tags/v<version> \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

验证成功时会输出`Verified OK`；归档文件与工作流签名的那个哪怕只差一个字节，验证也会失败。归档文件按标签引用镜像，因此也请按照[镜像](#镜像)中的说明验证镜像。

## 后续步骤

[升级](./8-upgrading.md)说明了如何把运行中的安装实例升级到任何类型的新版本，以及迁移失败时该怎么做。
