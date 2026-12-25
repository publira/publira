---
title: 边缘
description: 安装实例前面的负载均衡器、代理或CDN必须做什么。
published: 2026-11-03
updated: 2026-12-25
source_updated: 2026-12-25
redirect_from:
  - /deployments/reverse-proxy
---

浏览器或移动应用发送给安装实例的每个请求，都经由其边缘到达：即终止TLS并将请求转发给某个进程的任何东西。它可以是由您的平台管理的负载均衡器、Ingress或Gateway、位于两者之前的CDN、您自己运行的反向代理，或由其中若干个组成的链。Publira不依赖于它具体是哪一种，只依赖于边缘如何处理请求。

本页用主机名、路径和请求头来说明这一点，以便您据此配置平台所提供的任何边缘。[示例配置](./1-sample-configurations.md)将仓库中针对Traefik、nginx和Caddy的配置作为实现方式之一进行了介绍。

## 边缘必须做什么

下面的每项要求都适用于整个边缘。当边缘是一条链时，例如负载均衡器前面的CDN，每一跳各尽其职：一跳终止TLS，一跳负责路由，而每一跳都要放行上传和Webhook。

### 路由

请求所发往的主机名决定由哪个Web应用应答：

| 主机 | 进程 |
| --- | --- |
| 租户的域名，例如`comics.example.com` | `web-storefront` |
| 租户的控制台主机：`admin.<domain>`，或通过`--admin-domain`为其指定的主机 | `web-admin` |
| 平台控制台的主机，例如`platform.example.com`（如果您运行它） | `web-platform` |

每个租户都有自己的域名和控制台主机，而一个主机名只属于一个租户，因此边缘将它所服务的每个名称路由到这三者之一。名称的形式对Publira来说无关紧要：控制台主机不必以`admin.`开头，而以它开头的主机也只有在边缘将其发送到`web-admin`之后才是控制台主机。边缘如何处理不属于任何租户的主机，由您决定。

在上述每个主机上，再由路径决定是Web应用应答、`publira server`应答，还是边缘自己应答，按以下顺序判断：

| 路径                              | 进程                |
| --------------------------------- | ------------------- |
| 以`/images`开头                   | `publira server`    |
| 以`/rpc/publira.v1.`开头          | `publira server`    |
| `/rpc`，或其他以`/rpc/`开头的路径 | 无：由边缘应答`404` |
| 其他任何路径                      | 主机所选定的Web应用 |

`/images`是页面上显示的所有图片，`/rpc/publira.v1.`是浏览器和移动应用调用的公开API。`/rpc`下的其他内容一律不转发，原因见[只有公开API经过边缘](#只有公开api经过边缘)。其他一切都属于Web应用，包括`/api`：它们在`/api/v1`下应答自己的端点，其中包括外部服务的[Webhook](#webhook)。

公开API的前缀止于`v1`之后的点号，这样它只匹配过程调用，即`/rpc/publira.v1.<Service>/<Method>`。如果匹配不带点号的`/rpc/publira.v1`，还会匹配到只是开头相同的命名空间，例如`publira.v1beta`。优先匹配最长前缀的边缘，无需额外指定就能得到表中的顺序。

`publira server`位于`8000`端口，除非`PUBLIRA_PUBLIC_API_ADDR`为其指定了其他地址，见[`publira server`参考](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md)。在仓库构建的镜像中，各Web应用分别监听`3000`端口（`web-storefront`）、`4000`端口（`web-admin`）和`4100`端口（`web-platform`），除非您设置了它们的`PORT`。

边缘按原样转发路径，并按浏览器发送的原样转发`Host`请求头。Publira的路由带有`/rpc`和`/images`前缀，并且Publira根据主机名确定租户，因此去除前缀或改写`Host`的边缘将无法到达任何租户。

像负载均衡器那样检查转发目标健康状况的边缘，可以对每个进程探测`GET /readyz`。[健康检查](../../3-operations/11-monitoring.md#健康检查)说明了每个进程检查什么，以及当数据库停止应答时，让负载均衡器指向它意味着什么。

### 租户的图片主机

可以通过`--image-domain`或**图片主机**为租户指定专属的图片主机，详见[图片主机](../../3-operations/2-tenants.md#图片主机)。此后其网站的图片将在那里而不是在其域名上提供，而`publira server`是唯一应答该主机的进程：

| 主机 | 路径 | 进程 |
| --- | --- | --- |
| 租户的图片主机，例如`images.comics.example.com` | 以`/images`开头 | `publira server` |
| 租户的图片主机 | 其他任何路径 | 无：上面没有任何东西可以应答 |

没有Web应用为图片主机提供服务，公开API也不提供，因此边缘如何处理它的其他路径由您决定；示例配置会用它们自己的`404`应答。这里与其他所有主机一样，`Host`原样传递，因为`publira server`正是根据它确定租户。图片主机所到达的`publira server`为店面提供服务：它以`--role storefront`运行，或者完全不带`--role`。以`--role admin,platform`运行的进程会对那里的每张图片应答`404`。

图片主机可以通过与租户其他主机名相同的边缘到达`publira server`，也可以通过它自己的负载均衡器到达，详见[分开提供图片和公开API](../7-scaling-out.md#分开提供图片和公开api)。无论由哪一个转发，它都要为该主机终止TLS，并按本页其余部分的要求处理其请求：[客户端地址](#客户端地址)、[请求所发往的主机](#请求所发往的主机)和[追踪上下文](#追踪上下文)对图片主机的适用方式与对租户域名相同。

### 只有公开API经过边缘

`publira server`在`/rpc`下、在公开API旁边提供租户控制台和平台控制台的API，即`publira.admin.v1`和`publira.platform.v1`，使用的是边缘转发到的同一个端口。没有任何请求通过边缘到达它们：`web-admin`和`web-platform`从它们自己的服务器端，通过私有网络上的`PUBLIRA_GRPC_URL`调用这些API，而移动应用只调用公开API。没有任何主机需要转发它们，因此边缘会用自己的`404`应答它们，在控制台主机上和在租户域名上都是如此。仍然转发它们的边缘会白白将两个API暴露在互联网上，连同它们在建立会话之前运行的每个调用：登录、重置密码、确认电子邮件地址，以及创建平台控制台的第一位运营人员。它们自身的身份验证（详见[控制台API](../../3-operations/12-security/index.md#控制台api)）在边缘规则之后依然有效。

以`publira server --role storefront`运行租户域名所到达的进程，是另一层独立的防护。边缘规则让控制台API的路径远离互联网；`--role storefront`则让控制台的数据库登录和服务令牌根本不出现在读者所到达的进程中。请继续将控制台主机的`/images`发送到`web-admin`通过`PUBLIRA_GRPC_URL`调用的那个`publira server`，并将它们的`/rpc/publira.v1.`发送到`web-admin`调用公开API时所用的那个：两者是同一个进程，除非`web-admin`的`PUBLIRA_PUBLIC_GRPC_URL`指向一个`--role storefront`进程，详见[按角色拆分服务器](../7-scaling-out.md#按角色拆分服务器)。

### TLS

边缘为它所服务的每个主机名终止TLS，并且每个主机名都需要证书：

- 每个租户的域名，例如`comics.example.com`。
- 每个租户的控制台主机，例如`admin.comics.example.com`。
- 平台控制台的主机（如果您运行它）。
- 每个租户的图片主机（如果有，并且由这个边缘提供服务）。

`*.comics.example.com`的通配符证书可以覆盖控制台主机，但不能覆盖`comics.example.com`本身，而使用自有域名的租户需要它自己的名称：没有一张证书能覆盖所有租户。证书从哪里来由边缘决定：可以是自行签发和续期证书的负载均衡器或CDN，可以是ACME客户端（例如代理内置的客户端），也可以是在别处签发、由您安装和续期的证书。

公共证书颁发机构签发的每张证书都会发布在证书透明度日志中，任何人都可以按域名搜索，因此位于租户域名下的控制台主机可以从网站的域名被找到。按照[使用专属域名的控制台主机](../../3-operations/2-tenants.md#使用专属域名的控制台主机)的建议使用独立域名的控制台主机，需要自己的证书才能保持分离：一张同时列出网站主机的证书会再次将两者关联起来。

用重定向将纯HTTP发送到HTTPS，这样只输入主机名的读者也能到达。在终止TLS的那一跳之后，边缘可以通过纯HTTP访问各进程：`PUBLIRA_TENANT_URL_SCHEME`保持为`https`，因为它描述的是读者打开的地址，而不是边缘如何访问进程。

对于经HTTPS到达边缘的请求，Web应用会在响应中附加`Strict-Transport-Security`响应头，让浏览器在一年内只通过HTTPS打开该主机。Web应用从读取主机的同一组请求头中读取请求的协议，如[请求所发往的主机](#请求所发往的主机)所述：除非`PUBLIRA_FORWARDED_HEADER_ENABLED`为`false`，先读取`Forwarded`的`proto=`，然后读取`X-Forwarded-Proto`。边缘要将其使用的请求头设置为读者所用的协议，并替换调用方发送的任何值。浏览器收到该响应头后，在一年期满之前只会通过HTTPS打开该主机，因此只有在主机停止提供HTTPS满一年后，才能再次通过纯HTTP提供它。

### 添加租户

通过`publiractl tenant create`或在平台控制台中创建的租户，一经创建即可提供服务，但它的两个主机名只有在边缘为其做好准备后才能到达它。在其工作人员打开控制台之前：

1. **DNS**。将租户的域名及其控制台主机指向边缘。
2. **证书**。让边缘为这两个名称提供证书。
3. **路由**。将其域名路由到`web-storefront`，将其控制台主机路由到`web-admin`，详见[路由](#路由)。

如果边缘将所有未指名的主机都发送到`web-storefront`，第3步只需处理控制台主机。示例配置会指名每个主机，因此每个示例都需要两者，按照[主机列表](./1-sample-configurations.md#主机列表)所述的方式提供。

指定了图片主机的租户，也需要在为其提供服务的边缘或负载均衡器上为该主机执行同样的三个步骤，并将其上的`/images`路由到`publira server`，详见[租户的图片主机](#租户的图片主机)。请在为租户指定图片主机之前完成这些步骤：从那时起，它的网站和应用都会从那里加载图片。

以后通过`publiractl tenant update --admin-domain`或平台控制台中的**管理域名**字段迁移控制台主机时，也遵循同样的顺序：在更改之前，将新名称加入DNS、证书和路由，在更改之后再移除旧名称。`--admin-domain ""`会将控制台迁回`admin.<domain>`。通过`--image-domain`或**图片主机**设置、迁移或清除图片主机时也是如此，`--image-domain ""`会让网站的图片重新在其域名上提供。

### 客户端地址

Publira会记录每个请求背后读者的地址：每次登录时、在审计日志中，以及作为按客户端实施的限制所依据的地址。它从`X-Forwarded-For`或标准的`Forwarded`请求头中读取该地址，并跳过它所信任的各跳，详见[Publira信任的代理](#publira信任的代理)。要让这个地址是读者自己的地址：

- **读者所连接的那一跳写入连接到它的地址**，写在`X-Forwarded-For`或`Forwarded`中，可以将请求头设为该地址，也可以将该地址追加到调用方发送的内容之后。除非另行配置，负载均衡器和CDN会对`X-Forwarded-For`执行其中一种操作。
- **之后的各跳保留该地址**，将请求头传递下去，可以追加、也可以不追加它们被访问时的来源地址。用连接到自己的地址替换该请求头的一跳，会用它前面那一跳的地址记录每位读者。
- **`PUBLIRA_TRUSTED_PROXIES`涵盖其地址会到达`publira server`的每一跳**：连接到它的那一跳，以及其地址被后续某一跳追加在读者地址之后的每一跳。如果某一跳自行找出读者的地址并用它替换请求头，而不是追加，那么它前面的各跳就不在链中，也就不需要列出。未设置时，它是私有地址范围，能覆盖在私有网络上运行的链；其公网地址会到达`publira server`的一跳，例如位于会追加请求头的负载均衡器前面的CDN，必须列出，详见[何时设置受信任的代理](#何时设置受信任的代理)。
- **不读取调用方发送的`Forwarded`请求头**。Publira优先读取`Forwarded`，其次才是`X-Forwarded-For`，因此如果将调用方的`Forwarded`原样传递，它所指名的客户端就会取代边缘写在`X-Forwarded-For`中的地址。要么由边缘从外部请求中移除`Forwarded`或自行设置它，要么在`publira server`、`web-storefront`、`web-admin`和`web-platform`上设置`PUBLIRA_FORWARDED_HEADER_ENABLED=false`。托管的负载均衡器通常会写入`X-Forwarded-For`并原样传递`Forwarded`，因此需要设置该变量。

#### Publira信任的代理

`publira server`不会把转发请求头中的第一个地址当作客户端的地址，因为最先发送请求的人可能把任何地址写在那里。它读取请求头中的地址，再加上请求到达时的来源地址，从右往左依次检查：属于受信任代理的地址会被跳过，第一个不属于的地址就是客户端。从受信任代理之外的地址到达的请求，无论其请求头写了什么，都以该地址记录。

Web应用也是同样性质的一跳。在代表读者发起的调用中，它会传递收到的`Forwarded`和`X-Forwarded-For`请求头，并在每个请求头后追加请求到达它时的来源地址；两者都没有收到时，则发送一个只包含该地址的`X-Forwarded-For`。因此，`publira server`会跳过Web应用及其前面的边缘，得到的地址与它为直接从边缘到达的请求所记录的地址相同。

当请求带有标准`Forwarded`请求头的`for=`参数时，地址取自这些参数，否则取自`X-Forwarded-For`。`PUBLIRA_FORWARDED_HEADER_ENABLED=false`会让`publira server`只从`X-Forwarded-For`读取客户端地址，并让各Web应用从`X-Forwarded-Host`而不是`Forwarded`的`host=`获取主机。请在全部四个进程上设置它，或者一个都不设置：如果边缘会传递调用方的`Forwarded`，那么仍在读取`Forwarded`的那个进程读到的依然是调用方的值。除了`true`和`false`之外，它还接受`1`、`0`、`t`和`f`，以及这些值的全大写或首字母大写形式，例如`TRUE`或`False`。任何其他值都会让`publira server`在启动时停止，并让发往Web应用的每个请求都失败。

受信任的代理由`publira server`和`web-storefront`上的`PUBLIRA_TRUSTED_PROXIES`指定，`web-storefront`以同样的方式找出读者的地址，以便将其传给租户的Google代码网关；请在两者上设置相同的值。它们是以逗号或空格分隔的地址和CIDR范围，例如`10.0.0.0/8, 203.0.113.7`。覆盖所有地址的范围，例如`0.0.0.0/0`，会被拒绝，因为信任每一跳会让调用方最先写入的地址成为客户端。未设置时，它们是环回、私有和链路本地地址范围：`127.0.0.0/8`、`::1`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`fc00::/7`和`fe80::/10`。这些范围覆盖了通过私有网络访问`publira server`的边缘和Web应用。设置了的值会替换这些范围，而不是在其基础上追加，因此请将您的边缘和Web应用所使用的私有范围与其他内容一并列出。不是地址或范围的值会让`publira server`在启动时停止，并让发往`web-storefront`上Google代码网关的每个请求都失败。`publira server`在确定图片请求所属的租户时，也只读取这些代理的`Forwarded`中的`host=`和`X-Forwarded-Host`。

#### 何时设置受信任的代理

- **某一跳从公网地址发起连接，而它之后的那一跳追加该地址**，而不是替换请求头，例如负载均衡器前面的CDN，或从私有范围之外的地址访问下一跳的负载均衡器。请列出该跳发起连接所用的地址范围，由其提供商公布。只有到达`publira server`的地址才需要信任，而每多列出一个范围，就多一个可能指定读者地址的范围。
- **边缘或某个Web应用从公网地址访问`publira server`**。否则它转发的每个请求都会以它的地址记录。
- **某个私有范围也能到达读者**，例如不经过边缘就能访问`publira server`的办公网络。请改为列出您的边缘和Web应用的地址：能到达读者的受信任范围，会让其中任何人都能自行指定地址。

### 请求所发往的主机

Web应用根据请求所发往的主机确定租户，并检查表单是否从租户自己的网站提交：依次取`Forwarded`请求头最右边的`host=`（除非`PUBLIRA_FORWARDED_HEADER_ENABLED`为`false`）、`X-Forwarded-Host`最右边的值，然后是`Host`。它们会在到达它们的任何请求上读取这些请求头，因此边缘要确保Web应用读取的无论哪一个，都指名浏览器所请求的主机：

- **`Host`原样传递**，这是[路由](#路由)的要求。
- **从外部请求中移除`X-Forwarded-Host`，或由边缘写入**，写在调用方发送的任何内容之后，指名浏览器所请求的主机。
- **`Forwarded`不带调用方写入的`host=`**：边缘移除该请求头或自行设置它，或者将`PUBLIRA_FORWARDED_HEADER_ENABLED`设为`false`，详见[客户端地址](#客户端地址)。
- **传递边缘路由请求时所依据的主机**。请求行本身也可以指名主机，例如`GET http://admin.comics.example.com/ HTTP/1.1`，而HTTP/1.1要求服务器以该主机为准，而不是`Host`。请传递该主机，或在`Host`指名另一个主机时应答`400`。

传递调用方`X-Forwarded-Host`的边缘，会让调用方能够让另一个租户在某个租户的主机名上应答，并能选择检查表单来源时所依据的主机。按请求行的主机路由、却传递指名另一个主机的`Host`的边缘，会让调用方能够把发往租户网站的请求经由其控制台主机的路由发送，从而绕过网站主机自身的速率限制，或把边缘不为任何租户服务的主机交给Web应用。

### 追踪上下文

边缘会从每个外部请求中移除`traceparent`、`tracestate`和`baggage`。Publira的进程会延续传入的`traceparent`所指名的追踪，因此能够设置它的调用方就能选择追踪以及请求是否被采样：将span附加到别人的追踪上，或导出超出您所设置的采样比例的追踪。没有这些请求头时，每个请求都会开始自己的追踪。Publira自身进程之间的调用不经过边缘，因此会保留它们的请求头。

### 读者所在地区

通过[Google代码网关](../../4-console/8-google-tag.md#google代码网关)提供Google代码的租户，会让`web-storefront`将代码的请求转发给Google，而Google根据该请求的`X-Forwarded-CountryRegion`请求头确定读者所在的地区，用于其地区报告和特定地区的默认同意设置。`web-storefront`发送边缘交给它的值，即ISO 3166-2代码，例如`JP-13`或`US-CA`；边缘没有交给它，或交给它的值是其他形式时，则不发送：

- **边缘从外部请求中移除`X-Forwarded-CountryRegion`**。如果传递调用方的值，任何读者都能让自己被报告为位于自己选择的地区。
- **知道读者所在地区的边缘会设置它**。能够查询连接到它的地址所在国家和地区的CDN或负载均衡器，可以将它们以这种形式写入该请求头，[ECS前方的CloudFront](../6-ecs-fargate/1-cloudfront.md#请求头)就是这样做的。之后的各跳将该请求头传递下去。

不知道地区的边缘只需移除该请求头，此时Google会将经由网关的代码请求报告为没有地区。Publira中没有其他地方读取它。

### 从页面上传图片

租户网站上读者的头像，以及在租户控制台中上传的图片——作者的头像、封面图、品牌标志和浏览器图标——都会被提交到选择它们的那个页面的路径，请求体最大为11 MiB。沿途的每一跳都必须在网站和控制台页面的路径上接受这个大小的请求体。更小的限制会在上传到达Publira之前就将其拒绝。

移动应用则不经过页面的路径，而是把读者的头像上传到公开API：最大10 MiB的图片以base64放在JSON请求中发送，因此在每个把`/rpc/publira.v1.`路由到公开API的主机名上，沿途的每一跳还必须接受最大15 MiB的请求体。更小的限制会拒绝读者在应用中选择的头像。

### 租户控制台中的上传

租户控制台的章节编辑界面会在一次上传中添加章节的页面，最大128 MiB，以连同multipart分帧最大129 MiB的请求体提交到控制台主机上的`/api/v1/episode-pages`。沿途的每一跳都必须在那里接受这个大小的请求体，负载均衡器、CDN、Web应用防火墙和代理都是如此。更小的限制会让整个章节的ZIP上传失败，并显示一条提示工作人员将其拆分的消息。

系列列表和系列的章节列表上的**从ZIP导入**会将最大256 MiB的ZIP提交到控制台主机上的`/api/v1/series-import`，因此每一跳都必须在那里接受这个大小的请求体。

上传也需要时间才能到达：300秒，足以在约7.2 Mbit/s的上行带宽下传完256 MiB，这也正是`web-admin`给请求完整到达的时间。限制请求可持续多长时间（而不是连接可空闲多长时间）的一跳，必须在这些路径上至少允许这么长的时间。

导入的结果要等ZIP中的所有章节都创建完成后才会产生，请求体到达后可能还需要好几分钟。为了不让任何一跳在这段时间里什么也收不到，`web-admin`会在导入开始后立即开始应答，并在发送结果之前每15秒发送一个换行符。因此，即使某一跳会关闭30秒或更长时间内没有收到任何内容的连接，无论导入耗时多久，连接也会保持打开，任何一跳都不需要在`/api/v1/series-import`上比在其他路径上等待更久。每一跳需要做的是：在这个路径上，应答到达多少就转发多少，而不是攒到完整后再转发。如果有一跳把应答攒着，它的下一跳在导入结束前就读不到任何内容。nginx默认会攒着应答，但不会攒着带有`X-Accel-Buffering: no`的应答，而`web-admin`会给这个应答加上该标头。限制整个请求耗时、而不是连接空闲时长的一跳，仍会中断超过该限制的导入，因此不要在这个路径上设置这类限制。导入被中断时，它仍在继续，工作人员却会看到它像是被中断了，控制台会提示他们在再次导入前检查系列。

### Webhook

外部服务会向`/api/v1/webhook/`下的URL发送请求，这些URL位于租户的网站上；只有平台的邮件服务商使用平台控制台主机上的URL：

- **支付服务商**在`/api/v1/webhook/payment/`下报告支付，例如`https://comics.example.com/api/v1/webhook/payment/stripe`。租户控制台会显示要向每个服务商注册的确切URL：**支付设置**下的**Webhook URL**，以及**应用内购买**下的**App Store服务器通知URL**和**Google Play实时开发者通知URL**。
- **入站邮件服务商**在`/api/v1/webhook/email/`下提交读者通过邮件对联系消息的回复：SendGrid Inbound Parse使用`/api/v1/webhook/email/sendgrid`，Resend使用`/api/v1/webhook/email/resend`，Mailgun Route使用`/api/v1/webhook/email/mailgun/json`，Amazon SES收件规则发布到的SNS主题使用`/api/v1/webhook/email/ses`，由Cloudflare Email Worker或出版社自己的邮件服务器提交的完整邮件则使用`/api/v1/webhook/email/mime`。
- **平台的邮件服务商**在运营人员启用[退信与垃圾邮件举报](../../3-operations/6-email.md#退信与垃圾邮件举报)之后，会在平台控制台主机的`/api/v1/webhook/mail-events/`下报告退信和垃圾邮件举报，例如`https://platform.example.com/api/v1/webhook/mail-events/sendgrid`。
- **邮件服务商**在`/api/v1/webhook/mail-events/`下报告通过租户自己的SMTP账户所发邮件的退信和垃圾邮件举报：Amazon SES发布反馈的SNS主题使用`/api/v1/webhook/mail-events/ses`，SendGrid Event Webhook使用`/api/v1/webhook/mail-events/sendgrid`，Mailgun webhook使用`/api/v1/webhook/mail-events/mailgun`。租户控制台会在[邮件](../../4-console/3-setup/7-email.md#退信与垃圾邮件举报)页面的**退信与垃圾邮件举报**下显示该URL。

[路由](#路由)已经将它们全部发送到各自主机的Web应用，因此不需要任何规则指名Webhook路径。每一跳都必须允许的是：

- **服务商可以从互联网访问该路径**。租户网站前面的IP允许列表、登录提示或机器人验证都必须放行这些请求，否则支付会被收取却从不记录，回复永远到不了控制台，邮件被退回的读者也会继续收到邮件。如果边缘只允许您自己的网络访问平台控制台的主机，也必须放行来自任何地址、发往该主机`/api/v1/webhook/mail-events/`的请求，否则退信和垃圾邮件举报都不会被记录。
- **请求体按服务商发送的原样到达**。每条通知都对其确切字节进行了签名，因此在这个路径上改写请求体的一跳会让Publira拒绝它。
- **`/api/v1/webhook/email/`下的请求体最大33 MiB**。SendGrid会连同附件一起提交回复，单封邮件最大可达它自己的30 MB上限。更小的限制会让带有大附件的回复变成投递失败，服务商会重试数天，然后将其丢弃。
- **`/api/v1/webhook/mail-events/`下的请求体最大1 MiB**。SendGrid会成批提交报告，每批最大768 KB。

支付Webhook需要的大小要小得多。一条通知只有几十KB，Publira对每条通知最多只读取64 KiB，因此能够按路径限制请求体大小的一跳，应当在`/api/v1/webhook/payment/`下拒绝超过1 MiB的请求体，每个[示例配置](./1-sample-configurations.md)都是这样做的。更大的请求体不可能是真实的通知，在边缘拒绝它，`web-storefront`就根本不会收到。

## WAF与速率限制

边缘前面的Web应用防火墙，例如AWS WAF、Cloud Armor或Cloudflare，会在看起来像攻击的请求到达您运行的任何东西之前将其拒绝。在您为Publira自身的部分请求（其中包括上传和Webhook）设置例外之前，它的托管规则会拒绝这些请求，详见[Web应用防火墙](../../3-operations/12-security/4-waf.md)。

`publira server`自己会按客户端限制匿名读取，但只是宽松地限制，默认值是示例配置所允许的两倍，而且从不限制Web应用以自身身份发起的调用，其中包括网站的搜索页面，这类调用由`web-storefront`自己限制。这项限制位于边缘的限制之后，针对的是什么都不限制的边缘，而不是用来取代边缘的限制：公开API、搜索和图片都必须在它前面按客户端进行限制，在那个WAF中或在边缘的代理中都可以，而Webhook和健康检查则永远不要限制。[速率限制](../../3-operations/12-security/5-rate-limits.md)说明了应该限制什么、限制到什么程度，以及服务器自己限制什么。

## 本节内容

- [示例配置](./1-sample-configurations.md)：仓库中的Traefik、nginx和Caddy示例配置，它们的后端地址和主机列表、代理前面的一跳，以及在每个示例中终止TLS。

## 后续步骤

边缘提供HTTPS之后，在控制台主机上[登录租户控制台](../2-installing.md#6-登录)。如果要运行您自己的代理，而不是配置平台所管理的代理，请从某个[示例配置](./1-sample-configurations.md)开始。
