---
title: Kubernetesでのリバースプロキシの設定
description: KubernetesクラスターでPubliraの前にGatewayかIngressを置き、cert-managerに証明書を発行させて、クラスターの外から動作を確認する手順を説明します。
published: 2026-10-29
updated: 2026-12-12
source_updated: 2026-12-12
---

このページは[Kubernetes](./index.md)の手順6で、[プロセスを起動する](./index.md#4-プロセスを起動する)で作成したServiceの前にリバースプロキシを置きます。[Publiraをセットアップする](./index.md#5-publiraをセットアップする)を済ませてから始めてください。

リバースプロキシは、[リバースプロキシで必要な設定](../4-edge/index.md#リバースプロキシで必要な設定)のとおり、ホストとパスに応じてリクエストを適切なServiceに振り分け、TLSを終端し、呼び出し元に決めさせてはならないヘッダーを削除します。また、[WAFとレート制限](../4-edge/index.md#wafとレート制限)のとおり、1人の読者が送れるリクエストの数を制限します。クラスターでこの役割を担うのは、Gateway APIを実装したコントローラーで動かすGatewayとHTTPRouteか、Ingressです。以下では両方について、同じ振り分けを設定する方法を説明します。

| ホスト | パス | Service |
| --- | --- | --- |
| テナントのドメイン | `/images`、`/rpc/publira.v1.…` | `publira-server`、ポート`8000` |
| テナントのドメイン | それ以外の`/rpc` | なし。リバースプロキシが`404`を返します |
| テナントのドメイン | そのほかすべて | `web-storefront`、ポート`3000` |
| テナントの管理画面のホスト | `/images`、`/rpc/publira.v1.…` | `publira-server`、ポート`8000` |
| テナントの管理画面のホスト | それ以外の`/rpc` | なし。リバースプロキシが`404`を返します |
| テナントの管理画面のホスト | そのほかすべて | `web-admin`、ポート`4000` |

`/rpc`配下で転送するのは公開API、つまり`publira.v1`だけです。[リバースプロキシを通すのは公開APIだけ](../4-edge/index.md#リバースプロキシを通すのは公開apiだけ)で説明しているとおり、管理画面は自分のAPIをクラスター内のネットワークで呼び出すので、それ以外にはリバースプロキシが自分で`404`を返します。パスと`Host`ヘッダーは、ブラウザーが送ったままServiceに届けます。どちらも書き換えないでください。

公開APIのプレフィックスは、パスセグメントの途中、`v1`の後のドットで終わります。Gatewayの`PathPrefix`もIngressの`Prefix`もセグメント単位で照合するので、どちらだけでもこのプレフィックスは指定できません。また、どちらのAPIにも、リクエストに自分で応答する仕組みがありません。この2点は実装に任されているので、以下の各節では、そこで使う実装での方法を説明します。

## 証明書

cert-managerは、GatewayやIngressに書いたすべてのホスト名の証明書を、Let's EncryptなどのACME発行者から発行し、更新します。Gatewayを使う場合は、cert-managerをGateway APIのサポートを有効にしてインストールします。Helmチャートなら`config.enableGatewayAPI: true`で有効になります。そのうえで、リバースプロキシを通じてACMEチャレンジに応答する発行者を作成します。

```yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: ops@example.com
    privateKeySecretRef:
      name: letsencrypt-account
    solvers:
      - http01:
          gatewayHTTPRoute:
            parentRefs:
              - name: publira
                namespace: publira
                kind: Gateway
                sectionName: http
```

Ingressの場合は、ソルバーを`http01: {ingress: {ingressClassName: <your class>}}`にします。チャレンジは各ホスト名のポート80からリバースプロキシに届くので、DNSレコードを先に登録しておきます。

## Gatewayを使う場合

ルートでは、Gateway APIがExtendedに分類している機能を2つ使います。HTTPSへのリダイレクトに使う`HTTPRouteSchemeRedirect`と、Webアプリへのリクエストにかかる時間の上限を外すための`HTTPRouteRequestTimeout`です。Extendedの機能は、サポートしていなくても実装はAPIに準拠しているとみなされます。各実装がどの機能をサポートしているかは、Gateway APIの[Implementations](https://gateway-api.sigs.k8s.io/docs/implementations/)のページで比べられ、各実装の適合性レポートへのリンクもあります。Envoy Gatewayは両方をサポートしています。どちらかをサポートしていない実装では、その部分を実装独自のリソースで実現するか、代わりに[Ingress](#ingressを使う場合)を使ってください。

Envoy Gateway固有の機能も2つ使います。1つは公開APIのプレフィックスを指定する`RegularExpression`のパスマッチで、正規表現の方言と優先順位はGateway APIでは実装に任されています。Envoy GatewayはRE2の正規表現をパス全体と照合し、プレフィックスより先に正規表現を試します。もう1つは、それ以外の`/rpc`に`404`を返すEnvoy Gateway独自の`HTTPRouteFilter`で、このフィルター自身がリクエストに応答します。

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: HTTPRouteFilter
metadata:
  name: not-found
spec:
  directResponse:
    statusCode: 404
```

ほかの実装では、正規表現でパスを照合する方法と`404`で応答する方法に、その実装独自のものを使ってください。

Gatewayには、ホスト名ごとのHTTPSリスナーと、平文のHTTPリスナーを1つ置きます。HTTPSリスナーにはそれぞれ、証明書を入れるSecretを指定します。HTTPリスナーは、HTTPSへのリダイレクトとACMEチャレンジへの応答を受け持ちます。`cert-manager.io/cluster-issuer`アノテーションがあると、cert-managerはHTTPSリスナーごとに、そのリスナーが指定するSecretへ証明書を発行します。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: publira
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
spec:
  gatewayClassName: <your class>
  listeners:
    - name: http
      protocol: HTTP
      port: 80
    - name: comics-example-com
      protocol: HTTPS
      port: 443
      hostname: comics.example.com
      tls:
        certificateRefs:
          - name: comics-example-com-tls
    - name: admin-comics-example-com
      protocol: HTTPS
      port: 443
      hostname: admin.comics.example.com
      tls:
        certificateRefs:
          - name: admin-comics-example-com-tls
```

HTTPRouteはWebアプリごとに1つ作成し、そのアプリのHTTPSリスナーに名前で接続して、ホスト名をリスナーから引き継ぎます。どのルールでも、すべての実装がサポートする`RequestHeaderModifier`フィルターで、トレースコンテキストのヘッダー、`Forwarded`、`X-Forwarded-Host`、`X-Forwarded-CountryRegion`をリクエストから削除します。

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: web-storefront
spec:
  parentRefs:
    - name: publira
      sectionName: comics-example-com
  rules:
    - matches:
        - path: { type: PathPrefix, value: /images }
        - path: { type: RegularExpression, value: '/rpc/publira\.v1\..*' }
      filters: &strip-request-headers
        - type: RequestHeaderModifier
          requestHeaderModifier:
            remove:
              - traceparent
              - tracestate
              - baggage
              - forwarded
              - x-forwarded-host
              - x-forwarded-countryregion
      backendRefs:
        - name: publira-server
          port: 8000
    - matches:
        - path: { type: PathPrefix, value: /rpc }
      filters:
        - type: ExtensionRef
          extensionRef:
            group: gateway.envoyproxy.io
            kind: HTTPRouteFilter
            name: not-found
    - matches:
        - path: { type: PathPrefix, value: / }
      filters: *strip-request-headers
      timeouts:
        request: 0s
      backendRefs:
        - name: web-storefront
          port: 3000
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: web-admin
spec:
  parentRefs:
    - name: publira
      sectionName: admin-comics-example-com
  rules:
    - matches:
        - path: { type: PathPrefix, value: /images }
        - path: { type: RegularExpression, value: '/rpc/publira\.v1\..*' }
      filters: &strip-request-headers
        - type: RequestHeaderModifier
          requestHeaderModifier:
            remove:
              - traceparent
              - tracestate
              - baggage
              - forwarded
              - x-forwarded-host
              - x-forwarded-countryregion
      backendRefs:
        - name: publira-server
          port: 8000
    - matches:
        - path: { type: PathPrefix, value: /rpc }
      filters:
        - type: ExtensionRef
          extensionRef:
            group: gateway.envoyproxy.io
            kind: HTTPRouteFilter
            name: not-found
    - matches:
        - path: { type: PathPrefix, value: / }
      filters: *strip-request-headers
      timeouts:
        request: 0s
      backendRefs:
        - name: web-admin
          port: 4000
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: https-redirect
spec:
  parentRefs:
    - name: publira
      sectionName: http
  rules:
    - filters:
        - type: RequestRedirect
          requestRedirect:
            scheme: https
            statusCode: 301
```

YAMLアンカー`&strip-request-headers`は、ルートのすべてのルールに同じフィルターを指定するためのものです。アンカーは`kubectl apply`が展開します。

### 公開APIと`404`

Envoy Gatewayは正規表現を先に試すので、`/rpc/publira\.v1\..*`に一致するパスは`publira-server`に届きます。それ以外の`/rpc`は、`not-found`フィルターを付けた`PathPrefix`のルールに一致します。`/api`は、ほかのパスと同じくWebアプリに届きます。フィルターを付けたルールに`backendRefs`がないのは、一致したリクエストにはすべてフィルターが応答し、どこにも転送しないからです。

### 削除するヘッダー

`traceparent`、`tracestate`、`baggage`は、[トレースコンテキスト](../4-edge/index.md#トレースコンテキスト)の要件に従って削除します。

Gatewayは、特に指定しない限り、呼び出し元が送った`Forwarded`と`X-Forwarded-Host`をそのまま渡します。[クライアントのアドレス](../4-edge/index.md#クライアントのアドレス)と[リクエストの送信先のホスト](../4-edge/index.md#リクエストの送信先のホスト)で説明しているとおり、Publiraはその両方を読みます。ここで削除しておけば、どのプロセスでも`PUBLIRA_FORWARDED_HEADER_ENABLED`を既定値のままにできます。

`X-Forwarded-CountryRegion`は、[読者の地域](../4-edge/index.md#読者の地域)の要件に従って削除します。Envoy Gatewayは自分では地域を調べないので、テナントのGoogleタグゲートウェイはGoogleに地域を送りません。[CloudFrontを使った公開](../6-ecs-fargate/1-cloudfront.md#ヘッダー)の例のように、Gatewayの前のCDNがこのヘッダーに読者の地域を設定するなら、`web-storefront`のルールの`remove`からこのヘッダーを外せば、地域が`web-storefront`に届きます。ただし、これが安全なのは、Gatewayに接続できるのがそのCDNだけの場合に限ります。

### アップロードのタイムアウト

`timeouts.request: 0s`は、Webアプリへのリクエストにかかる時間の上限をなくします。Gateway APIは、時間0をこの意味に定義しています。指定しないと、ルールには実装の既定値が適用され、それははるかに短いことがあります。Envoy Gatewayの既定値は、リクエストが届いてから応答するまでの15秒です。[テナント管理画面でのアップロード](../4-edge/index.md#テナント管理画面でのアップロード)で説明しているとおり、テナント管理画面でのエピソードのアップロードは、届くまでに最大300秒かかります。Gateway APIでは、`web-admin`がページを保存して応答する前のこの時間も、実装が計測に含めてよいことになっています。Webアプリ自身がリクエストの到着に300秒の上限を設けているので、リバースプロキシで別に上限を設ける必要はありません。

Gateway APIには、ボディのサイズを指定するフィールドがありません。Envoy Gatewayは、独自のポリシーで追加しない限りボディのサイズを制限しません。使う実装がボディのサイズを制限する場合は、管理画面のホストの`/api/v1/episode-pages`で129MiBまで、`/api/v1/series-import`で256MiBまで、テナントのドメインの`/api/v1/webhook/email/`で33MiBまで、どのホストでも`/rpc/publira.v1.`で15MiBまで、ほかのすべてのパスで11MiBまで許可してください。それぞれの大きさが必要な理由は[リバースプロキシで必要な設定](../4-edge/index.md#リバースプロキシで必要な設定)で説明しています。

### リダイレクト

`https-redirect`は`http`リスナーだけに接続し、そこに届いたリクエストをすべてHTTPSにリダイレクトします。証明書の発行中は、cert-managerがチャレンジ用のルートを同じリスナーに追加します。このルートは証明書の対象のホストを指定しているので、そのホストへの平文のHTTPリクエストはリダイレクトではなくこのルートが受け取ります。証明書が発行されてルートが削除されると、再びリダイレクトが応答します。

## Ingressを使う場合

Ingressのフィールドでは、リクエストヘッダーの削除もタイムアウトの設定もできないので、どちらもコントローラーの機能に頼ります。以下のマニフェストは、IngressコントローラーにTraefikを使う場合の例です。Traefikは、Helmチャートから次の値でインストールします。

```yaml
ports:
  web:
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
          permanent: true
  websecure:
    http:
      middlewares:
        - publira-strip-request-headers@kubernetescrd
    transport:
      respondingTimeouts:
        readTimeout: 300s
service:
  spec:
    externalTrafficPolicy: Local
```

Middlewareも2つ作成します。1つはヘッダーを削除するもので、上の`websecure`エントリーポイントが、受け取るすべてのリクエストに適用します。もう1つは転送する前に`404`で応答するもので、後述する残りの`/rpc`用のIngressが、自分のパスに適用します。

```yaml
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: strip-request-headers
spec:
  headers:
    customRequestHeaders:
      traceparent: ""
      tracestate: ""
      baggage: ""
      Forwarded: ""
      X-Forwarded-CountryRegion: ""
---
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: not-found
spec:
  ipAllowList:
    sourceRange: [255.255.255.255/32]
    rejectStatusCode: 404
```

Traefikには、リクエストに応答するだけのMiddlewareがありません。そこで`not-found`は、どの接続の送信元にもならないブロードキャストアドレスだけを許可し、ほかのすべてのアドレスを`404`で拒否するリストにしています。`rejectStatusCode`にはTraefik 3.4以降が必要です。

[クライアントのアドレス](#クライアントのアドレス)で説明しているとおり、Traefikは前段を信頼するよう設定しない限り、呼び出し元の`X-Forwarded-For`と`X-Forwarded-Host`を自分の値で置き換えるので、この2つは削除しなくてかまいません。一方、Traefikは自分では地域を調べないので、[読者の地域](../4-edge/index.md#読者の地域)の要件に従ってすべてのリクエストから`X-Forwarded-CountryRegion`を削除し、テナントのGoogleタグゲートウェイはGoogleに地域を送りません。`readTimeout`は、エピソードのアップロードに必要な300秒をリクエストの到着に与えます。Traefikはボディのサイズを制限しません。`web`のリダイレクトはACMEチャレンジもHTTPSに転送しますが、認証局はリダイレクトに従い、HTTPS側では証明書がまだなくてもチャレンジに応答します。ほかのコントローラーでは、これらをそれぞれそのコントローラー独自のアノテーションやリソースで実現してください。

そのうえで、Webアプリごとに1つのIngressでホストへのリクエストを振り分けます。Traefikは、`strictPrefixMatching`オプションが有効でない限り、`Prefix`と`ImplementationSpecific`のパスをセグメント単位ではなく文字列の前方一致で照合します。このオプションは無効のままにしてください。この照合のおかげで、パスセグメントの途中で終わる公開APIのプレフィックスを`/rpc/publira.v1.`で指定できます。Ingress APIはこの照合の意味をコントローラーに任せているので、このパスの種類は`ImplementationSpecific`にします。セグメント単位で照合するコントローラーでは、そのための独自のアノテーションやリソースが必要です。

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-storefront
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
spec:
  ingressClassName: traefik
  tls:
    - hosts: [comics.example.com]
      secretName: comics-example-com-tls
  rules:
    - host: comics.example.com
      http:
        paths: &storefront-paths
          - path: /images
            pathType: Prefix
            backend:
              { service: { name: publira-server, port: { number: 8000 } } }
          - path: /rpc/publira.v1.
            pathType: ImplementationSpecific
            backend:
              { service: { name: publira-server, port: { number: 8000 } } }
          - path: /
            pathType: Prefix
            backend:
              { service: { name: web-storefront, port: { number: 3000 } } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-admin
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
spec:
  ingressClassName: traefik
  tls:
    - hosts: [admin.comics.example.com]
      secretName: admin-comics-example-com-tls
  rules:
    - host: admin.comics.example.com
      http:
        paths: &admin-paths
          - path: /images
            pathType: Prefix
            backend:
              { service: { name: publira-server, port: { number: 8000 } } }
          - path: /rpc/publira.v1.
            pathType: ImplementationSpecific
            backend:
              { service: { name: publira-server, port: { number: 8000 } } }
          - path: /
            pathType: Prefix
            backend: { service: { name: web-admin, port: { number: 4000 } } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: api-not-found
  annotations:
    traefik.ingress.kubernetes.io/router.middlewares: publira-not-found@kubernetescrd
spec:
  ingressClassName: traefik
  tls:
    - hosts: [comics.example.com]
      secretName: comics-example-com-tls
    - hosts: [admin.comics.example.com]
      secretName: admin-comics-example-com-tls
  rules:
    - host: comics.example.com
      http:
        paths: &not-found-paths
          - path: /rpc
            pathType: Prefix
            backend:
              { service: { name: web-storefront, port: { number: 3000 } } }
    - host: admin.comics.example.com
      http:
        paths: *not-found-paths
```

`cert-manager.io/cluster-issuer`アノテーションがあると、cert-managerは各`tls`エントリーのホストの証明書を、エントリーが指定するSecretに発行します。`api-not-found`にはこのアノテーションを付けず、ほかの2つのIngressで発行された証明書を読み込ませます。

`api-not-found`は、両方のホストで残りの`/rpc`を受け取り、`not-found`のMiddlewareで応答します。Traefikは長いルールから順に試すので、`/rpc/publira.v1.`のパスはそれぞれのIngressが受け持ったままで、`/`も引き続きWebアプリに届きます。バックエンドにリクエストが届くことはなく、Ingressのパスにはバックエンドが必要なので指定しているだけです。バックエンドを`publira-server`ではなくWebアプリにしているのは、万一Middlewareがなくなっても、リクエストが管理画面のAPIではなく、そのパスにページのないWebアプリに届くようにするためです。Traefikは`/rpc`を文字列として照合するので、`/rpcabc`のようなパスにも`404`を返しますが、そのパスにページのあるWebアプリもありません。

## クライアントのアドレス

Publiraはリクエストごとに、その送信元の読者のアドレスを記録します。[クライアントのアドレス](../4-edge/index.md#クライアントのアドレス)で説明しているとおり、アドレスはリバースプロキシが書き込む`X-Forwarded-For`ヘッダーから読みます。クラスターでは、記録されるアドレスが本当に読者のものになるかどうかを、次の点が左右します。

### 読者のアドレスをコントローラーまで届ける

`LoadBalancer`タイプのServiceが接続をそのまま転送する場合 (多くのクラウドのロードバランサーのパススルーモードなど)、接続はロードバランサーが選んだいずれかのノードを経由して届きます。既定の`externalTrafficPolicy: Cluster`では、接続がコントローラーのPodに届く前に、そのノードが読者のアドレスを自分のアドレスに置き換えてしまいます。コントローラーのServiceに`externalTrafficPolicy: Local`を設定してください。接続はコントローラーのPodが動いているノードにだけ、送信元アドレスを保ったまま届くようになります。

どこで設定するかはコントローラーによります。Envoy Gatewayは、特に指定しない限り、Gatewayのために作成するServiceにこの値を設定します。上のTraefikの値では、チャートが作成するServiceに設定しています。HTTPを自分で終端するロードバランサーは、代わりに読者のアドレスを`X-Forwarded-For`に書き込みます。その場合は、後述のとおりロードバランサー自身のアドレスを信頼します。

### `PUBLIRA_TRUSTED_PROXIES`にクラスター内のプロキシを指定する

コントローラーのPodとWebアプリのPodは、Podのアドレスから`publira server`に接続するので、値にはPodのアドレス範囲を指定します。[プロセスを起動する](./index.md#4-プロセスを起動する)の`publira-server`と`web-storefront`のDeploymentも、この値にしています。

未設定だと、ノードのアドレスも含めて、すべてのプライベートアドレスの範囲を信頼します。その状態で`externalTrafficPolicy`が`Cluster`のままだと、ノードのアドレスからコントローラーに届いたリクエストは、呼び出し元が自分で`X-Forwarded-For`に書いた任意のアドレスで記録されてしまいます。Podの範囲だけを指定していれば、そのようなリクエストはノードのアドレスで記録されます。すべての読者が1つのアドレスを共有することになりますが、読者がアドレスを好きに選ぶことはできません。

### コントローラーの前のプロキシを2か所で信頼させる

コントローラーの前でHTTPを終端するロードバランサーやCDNは、[前段にロードバランサーやCDNを置く場合](../4-edge/1-sample-configurations.md#前段にロードバランサーやcdnを置く場合)で説明しているとおり、`X-Forwarded-For`を呼び出し元の値に追記せず、自分に接続してきたアドレスに設定します。コントローラーは、このヘッダーをそのまま渡す必要があります。

- Envoy Gatewayは、受け取った`X-Forwarded-For`を残して前段のアドレスを追記するので、設定は要りません。
- Traefikは、エントリーポイントが前段を信頼していない限り、このヘッダーを置き換えます。上のHelmの値の`ports.websecure.forwardedHeaders.trustedIPs`に、前段のアドレスを追加してください。するとTraefikは前段から届いた`X-Forwarded-Host`も残します。Webアプリはこのヘッダーからテナントを判別するので、前段にはこのヘッダーも設定させます。

続けて、同じアドレスを`PUBLIRA_TRUSTED_PROXIES`にPodの範囲と並べて追加します。[信頼するプロキシを設定する場合](../4-edge/index.md#信頼するプロキシを設定する場合)で説明しているとおり、これで`publira server`は前段のアドレスを読み飛ばし、前段が書き込んだアドレスを採用します。コントローラー側の設定がなければ、`PUBLIRA_TRUSTED_PROXIES`をどう設定しても、すべての読者が前段のアドレスで記録されます。信頼するのは前段自身のアドレスだけにしてください。読者からの接続も届くアドレス範囲を信頼すると、どの読者も好きなアドレスを名乗れてしまいます。

## レート制限

[WAFとレート制限](../4-edge/index.md#wafとレート制限)で説明しているとおり、テナントのドメインへの公開API、検索、画像のリクエストは、`publira server`の手前で読者ごとに制限する必要があります。サーバー自身の制限はこれよりゆるく、何も制限しないリバースプロキシに備えたものです。Gateway APIにもIngress APIにもレート制限を指定するフィールドがないので、制限はクラスターの前に置くWAFか、以下で説明するコントローラー独自のリソースでかけます。

コントローラーの前に置くクラウドのロードバランサーやCDNには、たいていWebアプリケーションファイアウォールが付いています。付いている場合は、[マネージドのWAFやCDNで制限する](../../3-operations/12-security/5-rate-limits.md#マネージドのwafやcdnで制限する)のとおりそこで制限し、コントローラーでは制限しません。付いていなければ、以下のとおりコントローラーで制限します。どちらの場合も、[レート制限](../../3-operations/12-security/5-rate-limits.md)で説明しているとおり、管理画面のホストは`publira server`自身の制限に任せ、Webhookとヘルスチェックは制限しません。

コントローラーは、自分から見えるアドレスごとに読者を数えます。[クライアントのアドレス](#クライアントのアドレス)の設定が済んでいれば、これは読者自身のアドレスです。コントローラーのレプリカはそれぞれ別々に数えるので、レプリカが複数あると、接続が複数のレプリカに分かれて届く読者は、届いたレプリカの数を上限に掛けた件数まで受け付けられます。

### Envoy Gatewayの場合

`web-storefront`のHTTPRouteに付けた`BackendTrafficPolicy`で、テナントのドメインのパスを制限します。管理画面のホストのルートには影響しません。各ルールは対象のパスへのリクエストをアドレスごとに数え、[マネージドのWAFやCDNで制限する](../../3-operations/12-security/5-rate-limits.md#マネージドのwafやcdnで制限する)の表にある1分あたりの件数を上限にします。Envoy Gatewayは、マネージドのWAFの時間枠と同じように、1分に1回ルールの上限の件数をまとめて補充し、それとは別のバーストはありません。ローカルの制限がアドレスごとに別々に数えるのは、Envoy Gateway 1.4以降です。

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: BackendTrafficPolicy
metadata:
  name: rate-limits
spec:
  targetRefs:
    - group: gateway.networking.k8s.io
      kind: HTTPRoute
      name: web-storefront
  rateLimit:
    local:
      rules:
        - clientSelectors:
            - path: &public-api
                type: RegularExpression
                value: '/rpc/publira\.v1\..*'
              sourceCIDR: &ipv4
                type: Distinct
                value: 0.0.0.0/0
          limit: &public-api-limit
            requests: 1320
            unit: Minute
        - clientSelectors:
            - path: &search-rpc
                type: RegularExpression
                value: '/rpc/publira\.v1\.CatalogService/SearchPublished.*'
              sourceCIDR: *ipv4
          limit: &search-limit
            requests: 140
            unit: Minute
        - clientSelectors:
            - path: &search-page
                type: RegularExpression
                value: '(/[a-z]{2}(-[A-Za-z]{4})?)?/search/?(\?.*)?'
              sourceCIDR: *ipv4
          limit: *search-limit
        - clientSelectors:
            - path: &images
                type: PathPrefix
                value: /images
              sourceCIDR: *ipv4
          limit: &images-limit
            requests: 4200
            unit: Minute
        - clientSelectors:
            - path: *public-api
              sourceCIDR: &ipv6
                type: Distinct
                value: "::/0"
          limit: *public-api-limit
        - clientSelectors:
            - path: *search-rpc
              sourceCIDR: *ipv6
          limit: *search-limit
        - clientSelectors:
            - path: *search-page
              sourceCIDR: *ipv6
          limit: *search-limit
        - clientSelectors:
            - path: *images
              sourceCIDR: *ipv6
          limit: *images-limit
```

- ルールは、パスとクエリ文字列を合わせた全体と正規表現を照合します。各正規表現が末尾にクエリ文字列を許しているのはそのためです。`PathPrefix`はルートと同じくセグメント単位で照合するので、セグメントの途中で終わる公開APIのプレフィックスは、ここでも正規表現で指定します。
- 公開APIの検索の呼び出しは、公開APIのルールにも一致します。Envoy Gatewayは、2つの上限のうち厳しい方を適用します。
- 1つの`sourceCIDR`が対象にできるアドレスファミリーは1つだけなので、各上限はIPv4とIPv6で1回ずつ書きます。IPv6の接続を受け付けないGatewayなら、最初の4つのルールだけで足ります。
- 上限を超えたリクエストには、Envoyが自分で`429`を返します。リクエストはバックエンドには届きません。

[クライアントのアドレス](#クライアントのアドレス)で説明しているように、Gatewayの前でHTTPを終端する前段がある場合、Envoyは前段が書き込んだアドレスを読むよう設定されるまで、すべての読者を前段のアドレスとして数えます。Gatewayに付けた`ClientTrafficPolicy`で、前段のアドレスを指定してください。

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: ClientTrafficPolicy
metadata:
  name: client-address
spec:
  targetRefs:
    - group: gateway.networking.k8s.io
      kind: Gateway
      name: publira
  clientIPDetection:
    xForwardedFor:
      trustedCIDRs:
        - <the hop's addresses>
```

### Traefikの場合

Traefikの`rateLimit`のMiddlewareは、それを付けたルートへのリクエストを制限します。Ingressに付けたMiddlewareはそのIngressのすべてのパスに適用されるので、制限するパスには、Traefik独自のリソースである`IngressRoute`で専用のルートを用意します。`IngressRoute`の`priority`によって、同じパスでは[Ingressを使う場合](#ingressを使う場合)のIngressよりこれらのルートが優先されます。Middlewareのバーストとレートは、[設定例](../4-edge/1-sample-configurations.md)と同じ値にしています。

```yaml
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: rate-limit-public-api
spec:
  rateLimit: { average: 20, burst: 120 }
---
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: rate-limit-search
spec:
  rateLimit: { average: 2, burst: 20 }
---
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata:
  name: rate-limit-images
spec:
  rateLimit: { average: 60, burst: 600 }
---
apiVersion: traefik.io/v1alpha1
kind: IngressRoute
metadata:
  name: rate-limits
spec:
  entryPoints: [websecure]
  tls: {}
  routes:
    - match: Host(`comics.example.com`) && PathPrefix(`/rpc/publira.v1.CatalogService/SearchPublished`)
      priority: 1001
      middlewares: [{ name: rate-limit-search }]
      services: [{ name: publira-server, port: 8000 }]
    - match: Host(`comics.example.com`) && PathPrefix(`/rpc/publira.v1.`)
      priority: 1000
      middlewares: [{ name: rate-limit-public-api }]
      services: [{ name: publira-server, port: 8000 }]
    - match: Host(`comics.example.com`) && PathRegexp(`^(/[a-z]{2}(-[A-Za-z]{4})?)?/search/?$`)
      priority: 1000
      middlewares: [{ name: rate-limit-search }]
      services: [{ name: web-storefront, port: 3000 }]
    - match: Host(`comics.example.com`) && PathPrefix(`/images`)
      priority: 1000
      middlewares: [{ name: rate-limit-images }]
      services: [{ name: publira-server, port: 8000 }]
```

- 各ルートは、Ingressと同じ転送先にパスを送ります。`websecure`エントリーポイントの`strip-request-headers`のMiddlewareも、Ingressと同じようにこれらのルートに適用されます。`tls: {}`は、各ホストのIngressのためにcert-managerが発行した証明書でそのホストを提供します。証明書はTraefikがホスト名で選びます。後から追加したテナントは、``(Host(`comics.example.com`) || Host(`manga.example.com`)) && …``のように、すべての`match`にそのドメインを加えます。
- Traefikはルートごとに別々に数えます。そのため、検索ページと公開APIの検索は、同じMiddlewareを使っていても別々に制限され、1つのルートに書いた複数のホストはそのルートの数を共有します。読者はバーストの件数まで一度に送ることができ、使った分はレートの速さで補充されます。それを超えたリクエストには、Traefikが自分で`429`を返します。

[クライアントのアドレス](#クライアントのアドレス)で説明しているように、Traefikの前でHTTPを終端する前段がある場合、Traefikは前段が書き込んだアドレスを読むよう設定されるまで、すべての読者を前段のアドレスとして数えます。3つのMiddlewareのそれぞれに、`trustedIPs`に指定した前段のアドレスを追加してください。

```yaml
rateLimit:
  average: 20
  burst: 120
  sourceCriterion:
    ipStrategy:
      excludedIPs:
        - <the hop's addresses>
```

## リバースプロキシの動作を確認する

リバースプロキシのServiceにアドレスが割り当てられたら、DNSレコードをそのアドレスに向けて、証明書が発行されるのを待ちます。発行された証明書は`kubectl get certificate`で`True`と表示されます。そのうえで、クラスターの外から振り分けを確認します。

```bash
curl -sI https://comics.example.com/ | head -1
curl -s https://comics.example.com/readyz
curl -s -X POST -H 'Content-Type: application/json' -d '{}' \
  https://comics.example.com/rpc/publira.v1.TenantService/GetTenant
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' \
  https://comics.example.com/rpc/publira.admin.v1.AdminAuditLogService/ListAuditLogs
curl -sI http://comics.example.com/ | grep -i '^location'
```

1つ目は`web-storefront`が`200`を返します。2つ目はreadinessの状態を返し、`publira server`とValkeyに接続できていれば`"status":"ok"`になります。3つ目は`publira server`に届き、空のリクエストとして`invalid_argument`で拒否されます。4つ目はテナント管理画面のAPIの呼び出しで、リバースプロキシは転送せずに`404`を返します。最後は`https://comics.example.com/`へのリダイレクトを返します。管理画面のホストでも同じコマンドを実行してください。管理画面はAPIをリバースプロキシ経由ではなくクラスター内のネットワークで呼び出すので、管理画面のホストでも管理画面のAPIには`404`が返ります。

確認が済んだら、Kubernetesのページの[ログインする](./index.md#7-ログインする)に戻ってください。
