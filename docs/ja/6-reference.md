---
title: リファレンス
description: コマンドのフラグ、環境変数、APIの呼び出しと認証方法、Webhookの配信の検証方法を、どこで調べればよいかをまとめています。
published: 2026-12-25
updated: 2026-12-27
source_updated: 2026-12-25
---

調べものをするためのページです。フラグや環境変数を確認したいオペレーターと、APIの呼び出し方やWebhookの署名を確認したいシステム連携の開発者に向けて書いています。知りたいことを表から探し、答えのあるページへのリンクをたどってください。作業を最初から最後まで順に進めたい場合は、[デプロイ](./2-deployments/index.md)、[運用](./3-operations/index.md)、[テナント管理画面](./4-console/index.md)を読んでください。

リンクの多くはGitHubのリポジトリに移動します。リポジトリのファイルは英語です。特定のリリースのドキュメントからリンクを開くと、そのリリース時点のファイルが表示されます。フラグ、環境変数、APIの呼び出しはリリースによって異なることがあるので、運用しているPubliraと同じリリースのドキュメントを読んでください。

## コマンドとフラグ

| 知りたいこと | 参照先 | 書いてあること |
| --- | --- | --- |
| `publiractl`の各コマンドの動作と、使えるフラグ | [`publiractl`のリファレンス](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md) | すべてのコマンドとそのフラグ、シークレットの渡し方、終了コードの意味 |
| `publiractl`の実行方法と、プラットフォーム管理画面との使い分け | [プラットフォーム管理画面とpubliractl](./3-operations/1-platform-console.md#どちらを使うか) | それぞれでできることと、`publiractl`に必要な接続先 |
| 定期ジョブを手動で実行する方法 | [`publiractl job`](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job) | ジョブの一覧と各ジョブの処理内容、ジョブごとのフラグと環境変数 |
| `publira server`のフラグ | [`--role`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#serving-some-roles---role)と[`--with-worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-the-worker---with-worker) | 一部のAPIだけを提供する方法と、ワーカーを同じプロセスで動かす方法 |
| `publira worker`のフラグ | [`--queue`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-some-queues---queue) | 一部のジョブキューだけを受け持つ方法 |

## 環境変数

まず、設定が必要な環境変数をまとめたデプロイのリファレンスを見てください。そこにない環境変数は任意で、それを読むプロセスのREADMEで説明しています。

| 知りたいこと | 参照先 | 書いてあること |
| --- | --- | --- |
| 必ず設定する環境変数 | [デプロイのリファレンス](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables) | プロセスごとの環境変数と、複数のプロセスで共有する値 |
| Docker Composeで動かす場合の環境変数 | [Docker Composeでの実行](https://github.com/publira/publira/blob/main/infra/deploy/README.md#running-it-with-docker-compose) | Docker Composeの構成一式のファイルと、`.env`で設定する内容 |
| `publira server`のそのほかの設定 | [`publira server`の環境変数](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables) | 待ち受けるアドレス、各サービスへの接続、信頼するプロキシ、ログ |
| `publira worker`のそのほかの設定 | [`publira worker`の環境変数](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables-1) | データベースへの接続、キュー、定期ジョブの設定 |
| ウェブアプリと`email-renderer`のそのほかの設定 | [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md)、[`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md)、[`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md)、[`email-renderer`](https://github.com/publira/publira/blob/main/apps/email-renderer/README.md)の各README | それぞれが読む環境変数と、それが関わる機能 |
| `image-processor`のそのほかの設定 | [`image-processor`の環境変数](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables) | アドレス、ログ、引き受ける処理の上限 |
| トレースとメトリクスを有効にする環境変数 | [監視](./3-operations/11-monitoring.md) | 設定する内容と、有効にしたときに各プロセスが送るもの |
| シークレットをファイルで渡す方法 | [ファイルでのシークレットの渡し方](./3-operations/12-security/index.md#ファイルでのシークレットの渡し方) | 名前に`_FILE`を付けた環境変数の使い方と、ファイルで渡すほうがよい理由 |

## API

`publira server`はAPIを`/rpc`配下で提供します。呼び出しは`/rpc/<package>.<Service>/<Method>`への`POST`です。各APIの定義には、呼び出しの一覧、フィールド、返すエラーが書いてあります。自作のソフトウェアから使えるAPIは次の2つです。

| API | 用途 | 接続先 | 定義 |
| --- | --- | --- | --- |
| 公開API (`publira.v1`) | 作品を探す、読む、購入する、自分のアカウントを管理するといった、読者の操作です。テナントのサイトとモバイルアプリが呼び出します | 各テナントのドメイン。リバースプロキシを通ります | [`proto/publira/v1/`](https://github.com/publira/publira/tree/main/proto/publira/v1) |
| 管理API (`publira.admin.v1`) | テナントのスタッフがテナント管理画面で行う操作です。出版社のシステムは、APIキーで許可された範囲を呼び出せます | プライベートネットワークのみ。リバースプロキシは転送しません | [`proto/publira/admin/v1/`](https://github.com/publira/publira/tree/main/proto/publira/admin/v1) |

同じ場所にあるほかのパッケージは、システム連携には使いません。

- [`publira.platform.v1`](https://github.com/publira/publira/tree/main/proto/publira/platform/v1)はオペレーター用のAPIで、プラットフォーム管理画面が呼び出します。オペレーターの作業を自動化するには、代わりに`publiractl`を実行してください。
- [`publira.email.v1`](https://github.com/publira/publira/tree/main/proto/publira/email/v1)と[`publira.image.v1`](https://github.com/publira/publira/tree/main/proto/publira/image/v1)は、Publiraのプロセスどうしが呼び出し合うための内部用のAPIです。
- [`publira.types.v1`](https://github.com/publira/publira/tree/main/proto/publira/types/v1)には呼び出せるものがなく、ほかのパッケージが共通で使うメッセージだけが入っています。

### 認証

認証方法はAPIによって異なり、一方のAPIの認証情報をもう一方で使うことはできません。

| 連携するもの | 認証方法 | 参照先 |
| --- | --- | --- |
| 作品や購入を読み取る、または作品を変更する、出版社のシステム | 管理APIで、テナントのAPIキーを使います | [リクエストの送り方](./4-console/10-api-keys-and-webhooks.md#リクエストの送り方) |
| テナントの公開中の作品を表示するクライアント | 公開APIで、認証は不要です。テナントは、ドメインを渡して`GetTenantByDomain`から得たIDで指定します | [`domain.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/domain.proto) |
| 読者がログインして使うクライアント | 公開APIで、ログインの応答に含まれるアクセストークンを`Authorization: Bearer <token>`として送ります | [`auth.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/auth.proto)と、サーバーの[認証のリファレンス](https://github.com/publira/publira/blob/main/server/README.md#authentication-jwt-access-tokens) |

管理画面のサービストークンである`PUBLIRA_WEB_SERVICE_TOKEN`と`PUBLIRA_PLATFORM_SERVICE_TOKEN`は、システム連携には使わないでください。どちらもすべてのテナントのデータを読み取れるので、[各シークレットの置き場所](./3-operations/12-security/index.md#各シークレットの置き場所)に挙げたプロセスだけに持たせます。

### 制限と互換性

| 知りたいこと | 参照先 | 書いてあること |
| --- | --- | --- |
| クライアントやAPIキーごとの呼び出し回数の上限 | [レート制限](./3-operations/9-platform-policies.md#レート制限) | 公開APIとAPIキーの上限と、オペレーターが上限を変える方法 |
| 公開APIを呼び出すクライアントが、アップグレード後も動くかどうか | [インストール済みのアプリと公開API](./2-deployments/10-releases.md#インストール済みのアプリと公開api) | 公開APIが追加だけになるのはどのリリースからか、それより前は何が保証されるか |
| 管理APIを呼び出すシステムが、アップグレード後も動くかどうか | [前のリリースとの互換性](https://github.com/publira/publira/blob/main/proto/README.md#compatibility-with-the-previous-release) | 呼び出しやフィールドを2つのリリースに分けて置き換える流れ。1つ目のリリースで、古いほうに非推奨の印が付きます |
| リバースプロキシが転送するパス | [ルーティング](./2-deployments/4-edge/index.md#ルーティング) | `publira server`に届くパスと、リバースプロキシ自身が応答するパス |

## APIキーとWebhook

どちらもテナント管理者がテナント管理画面で作成します。画面の使い方を含めて、[APIキーとWebhook](./4-console/10-api-keys-and-webhooks.md)で説明しています。

| 知りたいこと | 参照先 |
| --- | --- |
| スコープごとにAPIキーでできること | [キーの作成](./4-console/10-api-keys-and-webhooks.md#キーの作成) |
| APIキーの送り方と、エラーの意味 | [リクエストの送り方](./4-console/10-api-keys-and-webhooks.md#リクエストの送り方) |
| 作品を変更する呼び出しと、それによって上書きされるもの | [キーによる作品の変更](./4-console/10-api-keys-and-webhooks.md#キーによる作品の変更) |
| イベントの種類と、送られるタイミング | [イベント](./4-console/10-api-keys-and-webhooks.md#イベント) |
| 配信の本文とヘッダーの内容 | [本文](./4-console/10-api-keys-and-webhooks.md#本文) |
| 配信がPubliraから届いたものかを確かめる方法 | [配信の検証](./4-console/10-api-keys-and-webhooks.md#配信の検証) |
| 配信が再試行される条件と、もう一度送る方法 | [再試行と再送](./4-console/10-api-keys-and-webhooks.md#再試行と再送) |
| 自社ネットワーク内のアドレスに何も届かない理由 | [自社ネットワーク内へのWebhook](./3-operations/12-security/index.md#自社ネットワーク内へのwebhook) |
