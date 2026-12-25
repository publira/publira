---
title: 시작하기
description: Publira가 무엇인지, 누가 운영하는지, 어디서부터 읽으면 되는지 설명합니다.
published: 2026-11-03
updated: 2026-12-25
source_updated: 2026-12-25
---

Publira는 출판사가 자사 브랜드로 운영하는 만화 판매·배포 플랫폼입니다. 출판사와 편집자는 작가에게서 받은 작품을 페이지 이미지로 이루어진 시리즈와 에피소드로 등록하고, 독자는 웹이나 모바일 앱에서 작품을 구매해 읽습니다. Publira는 오픈 소스이며 일반적인 인프라에서 동작하도록 만들어져 있으므로, 설치 환경이 특정 클라우드 사업자에 묶이지 않습니다.

## 이 문서의 대상 독자

이 문서는 Publira 설치 환경을 운영하는 사람을 위해 쓰였습니다. 설치 환경을 배포하고 계속 가동하는 운영자, 그리고 콘솔에서 사이트를 설정하는 출판사의 스태프입니다. 각 페이지는 하나의 작업이나 하나의 질문에 답하며, 실제로 마주칠 가능성이 높은 순서대로 배치되어 있습니다.

만화를 출판하고 있고 Publira로 사이트를 운영할지 아직 검토하는 중이라면, 설치 방법보다 먼저 [출판사를 위한 안내](./7-publishers.md)를 읽어 보세요. 자체 사이트와 앱에 무엇이 필요한지, 외부 운영자에게 무엇을 맡길 수 있는지, 운영자와 무엇을 합의해야 하는지 설명합니다.

Publira 자체를 변경하려면 저장소에서 시작하세요. [CONTRIBUTING.md](https://github.com/publira/publira/blob/main/CONTRIBUTING.md)에 저장소의 구성, 툴체인, 풀 리퀘스트의 리뷰 방식이 설명되어 있습니다.

취약점으로 의심되는 문제를 발견했다면 공개 Issue에 올리지 말고 [보안 정책](https://github.com/publira/.github/blob/main/SECURITY.md)에서 설명하는 대로 비공개로 신고하세요. 그 밖의 문제는 해당 대상을 관리하는 GitHub 저장소의 Issue에 영어로 보고하세요.

- Publira의 동작이나 이 문서의 내용(어느 언어든)에 관한 문제: [publira/publira](https://github.com/publira/publira/issues)
- 내비게이션이나 언어 메뉴처럼 문서 사이트가 문서를 보여 주는 방식에 관한 문제: [publira/website](https://github.com/publira/website/issues)
- Publira와 별개로 단독으로 사용하는 라이브러리의 문제: [publira/comic-viewer](https://github.com/publira/comic-viewer/issues)와 같은 해당 라이브러리의 저장소

어디에 보고해야 할지 구분하는 방법과 보고에 적을 내용은 [Where to open an Issue](https://github.com/publira/publira/blob/main/CONTRIBUTING.md#where-to-open-an-issue)(영어)에 설명되어 있습니다.

## Publira 설치 환경이 제공하는 것

하나의 설치 환경은 하나 이상의 출판사를 서비스하며, 각 출판사를 테넌트라고 부릅니다. 각 테넌트에는 다음이 제공됩니다.

- 테넌트 자체 도메인의 공개 사이트. 독자가 카탈로그를 둘러보고, 로그인하고, 작품을 읽는 곳입니다.
- 두 번째 호스트 이름의 콘솔. 출판사의 스태프가 작품, 에피소드, 독자, 사이트 설정을 관리하는 곳입니다.

선택 사항인 플랫폼 콘솔을 사용하면 운영자가 브라우저에서 모든 테넌트를 관리할 수 있습니다. 플랫폼 콘솔이 없으면 운영자는 `publiractl` 명령줄로 설치 환경을 관리합니다.

## 다음에 읽을 문서

- [배포](./2-deployments/index.md)에서는 설치 환경이 무엇으로 구성되는지, 그리고 설치 환경을 어떻게 서비스에 투입하는지 다룹니다.
- [운영](./3-operations/index.md)에서는 서비스를 시작한 설치 환경의 운영을 다룹니다. 테넌트 추가, 테넌트 스태프에게 접근 권한 부여, 플랫폼 콘솔의 운영자 관리가 포함됩니다.
- [테넌트 콘솔](./4-console/index.md)에서는 출판사의 스태프가 사이트를 운영하는 콘솔을 다룹니다. [작품 공개하기](./4-console/1-catalog/index.md)부터 시작하며, 시리즈와 그 에피소드, 그리고 작품이 속하는 레이블과 작가를 설명합니다.
- [모바일 앱](./5-mobile-app/index.md)에서는 테넌트 전용 iOS·Android 앱을 빌드하고 App Store와 Google Play에 게시하는 방법을 다룹니다.
- [레퍼런스](./6-reference.md)에서는 명령의 플래그, 환경 변수, API 호출, 웹훅 서명처럼 한 가지를 찾아볼 때 어디를 보면 되는지 안내합니다.
