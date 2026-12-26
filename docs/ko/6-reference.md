---
title: 레퍼런스
description: 명령의 플래그, 환경 변수, API 호출과 인증 방법, 웹훅 전송을 검증하는 방법을 어디에서 찾을 수 있는지 안내합니다.
published: 2026-12-25
source_updated: 2026-12-25
---

이 페이지는 무언가를 찾아볼 때 쓰는 페이지입니다. 플래그나 환경 변수를 찾는 운영자, API 호출이나 웹훅 서명을 확인하려는 연동 개발자를 위한 것입니다. 궁금한 내용을 표에서 찾아 답이 있는 페이지로 이동하세요. 작업을 처음부터 끝까지 진행하려면 [배포](./2-deployments/index.md), [운영](./3-operations/index.md), [테넌트 콘솔](./4-console/index.md)을 읽으세요.

많은 링크가 GitHub의 저장소로 연결되며, 저장소의 파일은 영어로 되어 있습니다. 특정 릴리스의 문서에서 링크를 열면 그 릴리스에 담긴 파일이 열립니다. 플래그, 환경 변수, API 호출은 릴리스마다 다를 수 있으므로, 설치 환경이 실행하는 릴리스의 문서를 읽으세요.

## 명령과 플래그

| 궁금한 내용 | 찾아볼 곳 | 다루는 내용 |
| --- | --- | --- |
| `publiractl` 명령은 무엇을 하고, 어떤 플래그를 받나요? | [`publiractl` 레퍼런스](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md) | 모든 명령과 그 플래그, 시크릿을 넘기는 방법, 종료 코드의 의미 |
| `publiractl`은 어떻게 실행하고, 언제 플랫폼 콘솔을 쓰는 편이 나은가요? | [플랫폼 콘솔과 publiractl](./3-operations/1-platform-console.md#둘-중-고르기) | 각각으로 할 수 있는 일과 `publiractl`에 필요한 연결 |
| 예약 작업을 직접 실행하려면 어떻게 하나요? | [`publiractl job`](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job) | 작업 목록과 각 작업이 하는 일, 작업별 플래그와 환경 변수 |
| `publira server`는 어떤 플래그를 받나요? | [`--role`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#serving-some-roles---role)과 [`--with-worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-the-worker---with-worker) | 일부 API만 제공하는 방법과 워커를 같은 프로세스에서 실행하는 방법 |
| `publira worker`는 어떤 플래그를 받나요? | [`--queue`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-some-queues---queue) | 일부 작업 큐만 맡기는 방법 |

## 환경 변수

설치 환경에서 설정해야 하는 변수를 정리한 배포 레퍼런스부터 보세요. 거기에 없는 변수는 선택 사항이며, 그 변수를 읽는 프로세스의 README에서 설명합니다.

| 궁금한 내용 | 찾아볼 곳 | 다루는 내용 |
| --- | --- | --- |
| 설치 환경에서 반드시 설정해야 하는 변수는 무엇인가요? | [배포 레퍼런스](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables) | 각 프로세스의 변수와 여러 프로세스가 공유하는 값 |
| Docker Compose 설치 환경은 어떤 변수를 읽나요? | [Docker Compose로 실행하기](https://github.com/publira/publira/blob/main/infra/deploy/README.md#running-it-with-docker-compose) | Compose 설치 환경의 파일과 `.env`에 담는 설정 |
| `publira server`에는 그 밖에 무엇을 설정할 수 있나요? | [`publira server`의 변수](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables) | 수신 주소, 각 서비스로의 연결, 신뢰하는 프록시, 로그 |
| `publira worker`에는 그 밖에 무엇을 설정할 수 있나요? | [`publira worker`의 변수](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables-1) | 데이터베이스 연결, 큐, 예약 작업의 설정 |
| 웹 앱이나 `email-renderer`에는 그 밖에 무엇을 설정할 수 있나요? | [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md), [`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md), [`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md), [`email-renderer`](https://github.com/publira/publira/blob/main/apps/email-renderer/README.md)의 README | 각각이 읽는 변수와 그 변수가 속한 기능 |
| `image-processor`에는 그 밖에 무엇을 설정할 수 있나요? | [`image-processor` 변수](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables) | 주소, 로그, 그리고 받아들이는 작업의 상한 |
| 트레이스와 메트릭을 켜는 변수는 무엇인가요? | [모니터링](./3-operations/11-monitoring.md) | 설정할 내용과 켰을 때 각 프로세스가 보고하는 것 |
| 프로세스에 시크릿을 파일로 넘기려면 어떻게 하나요? | [파일로 시크릿 넘기기](./3-operations/12-security/index.md#파일로-시크릿-넘기기) | 변수의 `_FILE` 형식과 이 방식을 권하는 이유 |

## API

`publira server`는 API를 `/rpc` 아래에서 제공하며, 호출은 `/rpc/<package>.<Service>/<Method>`로 보내는 `POST`입니다. 각 API의 정의에는 호출 목록과 필드, 응답하는 오류가 나와 있습니다. 직접 만드는 소프트웨어에서 쓸 수 있는 API는 다음 두 가지입니다.

| API | 용도 | 응답하는 곳 | 정의 |
| --- | --- | --- | --- |
| 공개 API, `publira.v1` | 카탈로그를 둘러보고, 읽고, 구매하고, 자신의 계정을 관리하는 등 독자가 하는 일입니다. 테넌트의 사이트와 모바일 앱이 호출합니다 | 각 테넌트의 도메인. 엣지를 거칩니다 | [`proto/publira/v1/`](https://github.com/publira/publira/tree/main/proto/publira/v1) |
| 관리 API, `publira.admin.v1` | 테넌트의 스태프가 테넌트 콘솔에서 하는 일입니다. 출판사의 자체 시스템은 API 키가 허용하는 부분을 호출합니다 | 사설 네트워크에서만. 엣지는 전달하지 않습니다 | [`proto/publira/admin/v1/`](https://github.com/publira/publira/tree/main/proto/publira/admin/v1) |

같은 위치에 있는 다른 패키지는 연동용이 아닙니다.

- [`publira.platform.v1`](https://github.com/publira/publira/tree/main/proto/publira/platform/v1)은 플랫폼 콘솔이 호출하는 운영자용 API입니다. 운영자의 작업을 자동화하려면 대신 `publiractl`을 실행하세요.
- [`publira.email.v1`](https://github.com/publira/publira/tree/main/proto/publira/email/v1)과 [`publira.image.v1`](https://github.com/publira/publira/tree/main/proto/publira/image/v1)은 내부용입니다. Publira의 프로세스들이 이 API로 서로를 호출합니다.
- [`publira.types.v1`](https://github.com/publira/publira/tree/main/proto/publira/types/v1)에는 호출이 없으며, 다른 패키지가 함께 쓰는 메시지가 들어 있습니다.

### 인증

호출에 담아야 하는 것은 API마다 다르며, 한 API의 자격 증명은 다른 API에서 받아들이지 않습니다.

| 연동 대상 | 인증 | 찾아볼 곳 |
| --- | --- | --- |
| 카탈로그나 구매를 읽거나 카탈로그를 변경하는 출판사의 시스템 | 관리 API에서 테넌트의 API 키를 사용합니다 | [요청 보내기](./4-console/10-api-keys-and-webhooks.md#요청-보내기) |
| 테넌트가 공개한 카탈로그를 보여 주는 클라이언트 | 공개 API에서 인증이 필요 없습니다. 테넌트는 그 도메인에 대해 `GetTenantByDomain`이 응답한 ID로 지정합니다 | [`domain.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/domain.proto) |
| 독자가 로그인하는 클라이언트 | 공개 API에서 로그인 응답에 담긴 액세스 토큰을 `Authorization: Bearer <token>`으로 보냅니다 | [`auth.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/auth.proto)와 서버의 [인증 레퍼런스](https://github.com/publira/publira/blob/main/server/README.md#authentication-jwt-access-tokens) |

콘솔의 서비스 토큰인 `PUBLIRA_WEB_SERVICE_TOKEN`과 `PUBLIRA_PLATFORM_SERVICE_TOKEN`은 연동용이 아닙니다. 둘 다 모든 테넌트의 데이터를 열 수 있으므로, [각 시크릿을 둘 수 있는 곳](./3-operations/12-security/index.md#각-시크릿을-둘-수-있는-곳)에 나오는 프로세스에만 둡니다.

### 제한과 호환성

| 궁금한 내용 | 찾아볼 곳 | 다루는 내용 |
| --- | --- | --- |
| 클라이언트나 키는 얼마나 많이 호출할 수 있나요? | [요청 제한](./3-operations/9-platform-policies.md#요청-제한) | 공개 API와 API 키의 제한, 운영자가 제한을 바꾸는 방법 |
| 공개 API를 호출하는 클라이언트는 업그레이드 뒤에도 계속 동작하나요? | [설치된 앱과 공개 API](./2-deployments/10-releases.md#설치된-앱과-공개-api) | 어느 릴리스부터 공개 API가 늘어나기만 하는지, 그 전에는 무엇을 약속하는지 |
| 관리 API를 호출하는 시스템은 업그레이드 뒤에도 계속 동작하나요? | [이전 릴리스와의 호환성](https://github.com/publira/publira/blob/main/proto/README.md#compatibility-with-the-previous-release) | 호출이나 필드를 두 릴리스에 걸쳐 바꾸는 방법. 첫 번째 릴리스에서 이전 것을 사용 중단 예정으로 표시합니다 |
| 엣지는 어떤 경로를 전달하나요? | [라우팅](./2-deployments/4-edge/index.md#라우팅) | `publira server`에 도달하는 경로와 엣지가 직접 응답하는 경로 |

## API 키와 웹훅

둘 다 테넌트 관리자가 테넌트 콘솔에서 만들며, [API 키와 웹훅](./4-console/10-api-keys-and-webhooks.md)에서 콘솔 화면과 함께 설명합니다.

| 궁금한 내용 | 찾아볼 곳 |
| --- | --- |
| 각 범위의 키로 무엇을 할 수 있나요? | [키 만들기](./4-console/10-api-keys-and-webhooks.md#키-만들기) |
| 키는 어떻게 보내고, 오류는 무엇을 뜻하나요? | [요청 보내기](./4-console/10-api-keys-and-webhooks.md#요청-보내기) |
| 어떤 호출이 카탈로그를 변경하고, 무엇을 덮어쓰나요? | [키로 카탈로그 변경하기](./4-console/10-api-keys-and-webhooks.md#키로-카탈로그-변경하기) |
| 어떤 이벤트가 있고, 각각 언제 전송되나요? | [이벤트](./4-console/10-api-keys-and-webhooks.md#이벤트) |
| 전송의 본문과 헤더에는 무엇이 담기나요? | [본문](./4-console/10-api-keys-and-webhooks.md#본문) |
| 전송이 Publira에서 온 것인지 어떻게 확인하나요? | [전송 검증](./4-console/10-api-keys-and-webhooks.md#전송-검증) |
| 전송은 언제 다시 시도되고, 다시 보내려면 어떻게 하나요? | [재시도와 다시 보내기](./4-console/10-api-keys-and-webhooks.md#재시도와-다시-보내기) |
| 자체 네트워크의 주소로는 왜 아무것도 전송되지 않나요? | [자체 네트워크로 보내는 웹훅](./3-operations/12-security/index.md#자체-네트워크로-보내는-웹훅) |
