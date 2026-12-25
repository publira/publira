---
title: はじめに
description: Publiraとは何か、誰が運用するのか、どこから読めばよいかを紹介します。
published: 2026-10-29
updated: 2026-12-25
source_updated: 2026-12-25
---

Publiraは、マンガを販売し配信するためのプラットフォームで、出版社が自社のブランドで運営します。出版社や編集者は著者から受け取った作品を、ページ画像からなるシリーズとエピソードとして登録します。読者はそれをWebやモバイルアプリで購入して読みます。Publiraはオープンソースで、一般的なインフラで動くように作られているので、特定のクラウドプロバイダーに縛られません。

## このドキュメントの対象読者

このドキュメントは、Publiraを運用する人に向けて書いています。Publiraをデプロイして稼働させ続けるオペレーターと、管理画面からサイトを設定する出版社のスタッフです。各ページは1つの作業か1つの疑問に答えるもので、実際に出会う順に並べています。

Publira自体に手を加えたい場合は、このドキュメントではなくリポジトリから読み始めてください。リポジトリの構成、ツールチェーン、プルリクエストのレビューの流れは[CONTRIBUTING.md](https://github.com/publira/publira/blob/main/CONTRIBUTING.md)で説明しています。

脆弱性と思われるものを見つけたら、公開のIssueには書かず、[セキュリティポリシー](https://github.com/publira/.github/blob/main/SECURITY.md)に従って非公開で報告してください。それ以外の問題は、対象を管理しているGitHubリポジトリのIssueに英語で報告してください。

- Publiraの動作や、このドキュメントの内容 (どの言語でも) に関する問題は、[publira/publira](https://github.com/publira/publira/issues)に報告します。
- ナビゲーションや言語メニューなど、ドキュメントサイトでの表示に関する問題は、[publira/website](https://github.com/publira/website/issues)に報告します。
- Publiraとは別に単体で使っているライブラリの問題は、[publira/comic-viewer](https://github.com/publira/comic-viewer/issues)のような、そのライブラリのリポジトリに報告します。

どこに報告すればよいか迷ったときの見分け方と、報告に書く内容は、[Where to open an Issue](https://github.com/publira/publira/blob/main/CONTRIBUTING.md#where-to-open-an-issue) (英語) で説明しています。

## Publiraが提供するもの

1つのPubliraで1社以上の出版社を受け持てます。出版社のことをテナントと呼び、テナントごとに次の2つを用意します。

- 公開サイト。テナント独自のドメインで動き、読者が作品を探したり、ログインして読んだりする場所です。
- 管理画面。公開サイトとは別のホスト名で動き、出版社のスタッフが作品、エピソード、読者、サイトの設定を管理する場所です。

プラットフォーム管理画面を導入すると、オペレーターはすべてのテナントをブラウザーから管理できます。導入は任意で、導入しない場合は`publiractl`コマンドで管理します。

## 次に読むページ

- [デプロイ](./2-deployments/index.md)は、Publiraを構成する要素と、Publiraを稼働させるまでの手順を説明します。
- [運用](./3-operations/index.md)は、稼働を始めたPubliraの運用を説明します。テナントの追加、テナントのスタッフへのアクセス権の付与、プラットフォーム管理画面のオペレーターなどを扱います。
- [テナント管理画面](./4-console/index.md)は、出版社のスタッフがサイトを運営する管理画面を説明します。まずは[作品の公開](./4-console/1-catalog/index.md)から読んでください。シリーズとそのエピソード、作品に設定するレーベルと著者を扱っています。
- [モバイルアプリ](./5-mobile-app/index.md)は、テナント独自のiOSアプリとAndroidアプリをビルドし、App StoreとGoogle Playで公開する方法を説明します。
- [リファレンス](./6-reference.md)は、コマンドのフラグ、環境変数、APIの呼び出し、Webhookの署名などを個別に調べたいときに、どこを見ればよいかを案内します。
