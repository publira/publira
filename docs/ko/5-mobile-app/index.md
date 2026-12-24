---
title: 모바일 앱
description: 테넌트 자체의 iOS 및 Android 앱을 빌드하고, 서명하고, 게시합니다.
published: 2026-11-03
updated: 2026-12-24
source_updated: 2026-12-24
---

모든 테넌트는 Publira 독자용 앱을 자체 이름으로 게시할 수 있습니다. 자체 런처 이름과 스토어 등록 정보, 자체 푸시 알림, 그리고 앱에서 열리는 사이트 링크를 갖춘 앱입니다. 이 페이지들은 운영자든 출판사의 스태프든 그 앱을 빌드하고 게시하는 사람을 위한 것이며, 앱의 바탕이 되는 Flutter 코드에 대한 지식을 전제로 하지 않습니다.

앱은 다운로드하는 것이 아니라 리포지토리에서 빌드합니다. 하나의 체크아웃으로 어느 테넌트의 앱이든 빌드할 수 있습니다. 앱을 특정 테넌트의 앱으로 만드는 것은 모두 리포지토리 밖에 보관하는 작은 파일인 앱 매니페스트와, 빌드가 환경에서 읽는 값에 들어 있습니다.

## 시작하기 전에

- **테넌트의 사이트가 서비스 중이어야 합니다.** 앱은 모든 것을 테넌트의 공개 사이트에서 읽어 오며, 스토어는 앱이 주장하는 링크를 같은 호스트와 대조해 확인합니다. 설치 환경을 서비스에 투입하는 방법은 [배포](../2-deployments/index.md)에서 다룹니다.
- 앱을 게시하는 출판사 명의의 **Apple Developer Program 멤버십과 Google Play Console 개발자 계정**. 둘 다 유료이며 승인에 시간이 걸리므로 먼저 신청하세요.
- 푸시 알림을 위한 **Firebase 프로젝트**. 무료입니다.
- 앱과 앱이 호출하는 API가 같은 릴리스가 되도록, **설치 환경이 실행 중인 릴리스의 체크아웃**. 앱을 업데이트하지 않는 독자도 설치 환경이 업그레이드된 뒤 계속 앱을 사용할 수 있으며, 그 기간은 [설치된 앱과 공개 API](../2-deployments/10-releases.md#설치된-앱과-공개-api)에서 설명하는 보장을 따릅니다.
- **앱을 빌드할 컴퓨터.** Android는 Linux, macOS, Windows에서 빌드되며, iOS는 Xcode가 있는 Mac에서만 빌드됩니다. 둘 다 [사전 요구 사항](https://github.com/publira/publira/blob/main/mobile/README.md#prerequisites)에서 설명하듯 리포지토리가 고정한 버전의 Flutter SDK가 필요합니다. 리포지토리의 Dev Container에는 Flutter가 설치되며, `pnpm install:android`로 Android SDK와 JDK를 추가할 수 있습니다.

클론한 뒤 리포지토리 루트에서 `pnpm install --frozen-lockfile`을 실행하세요. 앱을 준비하려면 `pnpm install:mobile`를, 전체 개발 환경을 설정하려면 `pnpm run setup`을 실행하세요.

## 이 섹션의 내용

처음 여섯 페이지는 작업 순서를 따릅니다. 첫 릴리스에서는 모든 페이지를 거치며, 이후 릴리스에서는 빌드와 제출만 거칩니다. 마지막 페이지는 이에 대해 책임지는 스태프를 위해 앱이 기기에 보관하는 것을 설명합니다.

- [앱 매니페스트](./1-app-manifest.md): 앱의 이름, 앱이 제공하는 테넌트, 스토어가 앱을 식별하는 식별자를 정합니다.
- [빌드와 서명](./2-building.md): 매니페스트로부터 서명된 Android App Bundle과 iOS 아카이브를 만듭니다.
- [푸시 알림](./3-push-notifications.md): Firebase 프로젝트, Apple의 푸시 키, 그리고 테넌트 콘솔이 발송에 사용하는 자격 증명.
- [앱 링크](./4-app-links.md): 테넌트 사이트로의 링크가 앱에서 열리게 합니다.
- [인앱 결제와 로그인](./5-purchases-and-sign-in.md): 앱이 스토어를 통해 에피소드를 판매하고 독자를 Apple, Google 및 Microsoft로 로그인시키는 데 필요한 것.
- [스토어 제출](./6-store-submission.md): 스토어 등록 정보, 그리고 App Review와 Google Play 심사가 출판사에 요구하는 것.
- [오프라인 읽기](./7-offline-reading.md): 앱이 네트워크 없이 읽기 위해 저장하는 것, 유료 에피소드를 읽을 수 있는 기간, 그리고 스크린샷 안내.
