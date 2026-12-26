---
title: 參考
description: 命令的旗標、環境變數、API的呼叫與驗證方式，以及如何驗證Webhook傳送，分別該到哪裡查詢。
published: 2026-12-25
source_updated: 2026-12-25
---

本頁用於查詢資料，寫給需要查旗標或環境變數的營運人員，以及需要查API呼叫或Webhook簽章的整合開發者。請找到您的問題，再循連結前往提供答案的頁面。若要從頭到尾完成一項工作，請改為閱讀[部署](./2-deployments/index.md)、[營運](./3-operations/index.md)或[租戶主控台](./4-console/index.md)。

許多連結會前往GitHub上的儲存庫，其中的檔案為英文。從某個版本的文件開啟這些連結時，看到的是該版本中的檔案。旗標、環境變數與API呼叫在不同版本中可能不同，因此請閱讀與您的安裝實例所執行版本相同的文件。

## 命令與旗標

| 問題 | 在哪裡查詢 | 涵蓋的內容 |
| --- | --- | --- |
| 某個`publiractl`命令做什麼、接受哪些旗標？ | [`publiractl`參考](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md) | 所有命令及其旗標、如何提供密鑰給命令，以及結束代碼的意義 |
| 如何執行`publiractl`，什麼時候較適合使用平台主控台？ | [平台主控台與publiractl](./3-operations/1-platform-console.md#在兩者之間選擇) | 兩者各自能做的事，以及`publiractl`需要的連線 |
| 如何手動執行某個排程工作？ | [`publiractl job`](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#job) | 工作清單、每個工作做的事，以及各自的旗標與環境變數 |
| `publira server`接受哪些旗標？ | [`--role`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#serving-some-roles---role)與[`--with-worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-the-worker---with-worker) | 只提供部分API，以及在同一個處理程序中執行worker |
| `publira worker`接受哪些旗標？ | [`--queue`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#hosting-some-queues---queue) | 只負責部分工作佇列 |

## 環境變數

請先查看部署參考，其中列出安裝實例必須設定的變數。未列在其中的變數為選用，在讀取它的處理程序的README中說明。

| 問題 | 在哪裡查詢 | 涵蓋的內容 |
| --- | --- | --- |
| 安裝實例必須設定哪些變數？ | [部署參考](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables) | 每個處理程序的變數，以及多個處理程序共用的值 |
| Docker Compose安裝實例讀取哪些變數？ | [使用Docker Compose執行](https://github.com/publira/publira/blob/main/infra/deploy/README.md#running-it-with-docker-compose) | Compose安裝實例的檔案，以及`.env`中的設定 |
| `publira server`還可以設定什麼？ | [`publira server`的變數](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables) | 接聽位址、與各服務的連線、信任的代理伺服器與記錄 |
| `publira worker`還可以設定什麼？ | [`publira worker`的變數](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#main-environment-variables-1) | 資料庫連線、佇列，以及排程工作的設定 |
| Web應用程式或`email-renderer`還可以設定什麼？ | [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md)、[`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md)、[`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md)與[`email-renderer`](https://github.com/publira/publira/blob/main/apps/email-renderer/README.md)的README | 各自讀取的變數，以及變數所屬的功能 |
| `image-processor`還可以設定什麼？ | [`image-processor`的變數](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables) | 它的位址、日誌，以及它所接受工作量的上限 |
| 哪些變數用來啟用追蹤與指標？ | [監控](./3-operations/11-monitoring.md) | 需要設定的內容，以及啟用後每個處理程序回報什麼 |
| 如何以檔案提供密鑰給處理程序？ | [以檔案提供密鑰](./3-operations/12-security/index.md#以檔案提供密鑰) | 變數的`_FILE`形式，以及為什麼應優先使用它 |

## API

`publira server`在`/rpc`下提供API，一次呼叫就是送往`/rpc/<package>.<Service>/<Method>`的一個`POST`。各API的定義列出它的呼叫、欄位與回應的錯誤。其中兩個API可供您自行撰寫的軟體使用：

| API | 用途 | 在哪裡回應 | 定義 |
| --- | --- | --- | --- |
| 公開API，`publira.v1` | 讀者所做的事：瀏覽作品目錄、閱讀、購買，以及管理自己的帳戶。租戶的網站與行動應用程式會呼叫它 | 每個租戶的網域，經過邊緣 | [`proto/publira/v1/`](https://github.com/publira/publira/tree/main/proto/publira/v1) |
| 管理API，`publira.admin.v1` | 租戶的工作人員在租戶主控台中所做的事。出版社自有的系統可以呼叫API金鑰允許的部分 | 僅限私有網路，因為邊緣不會轉送它 | [`proto/publira/admin/v1/`](https://github.com/publira/publira/tree/main/proto/publira/admin/v1) |

與它們放在一起的其他套件不用於整合：

- [`publira.platform.v1`](https://github.com/publira/publira/tree/main/proto/publira/platform/v1)是營運人員的API，由平台主控台呼叫。若要將營運人員的工作自動化，請改為執行`publiractl`。
- [`publira.email.v1`](https://github.com/publira/publira/tree/main/proto/publira/email/v1)與[`publira.image.v1`](https://github.com/publira/publira/tree/main/proto/publira/image/v1)供內部使用：Publira自身的處理程序透過它們互相呼叫。
- [`publira.types.v1`](https://github.com/publira/publira/tree/main/proto/publira/types/v1)不提供任何呼叫，只包含其他套件共用的訊息。

### 驗證

呼叫需要帶有什麼取決於所用的API，一個API的認證資訊不會被另一個API接受：

| 整合 | 驗證方式 | 在哪裡查詢 |
| --- | --- | --- |
| 出版社自有的系統，用於讀取作品目錄或購買紀錄，或變更作品目錄 | 在管理API上使用租戶的API金鑰 | [發出請求](./4-console/10-api-keys-and-webhooks.md#發出請求) |
| 顯示租戶已發布作品目錄的用戶端 | 在公開API上不需要驗證。呼叫以`GetTenantByDomain`針對租戶網域回應的ID來指明租戶 | [`domain.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/domain.proto) |
| 讀者登入使用的用戶端 | 在公開API上，以`Authorization: Bearer <token>`傳送登入後取得的存取權杖 | [`auth.proto`](https://github.com/publira/publira/blob/main/proto/publira/v1/auth.proto)，以及伺服器的[驗證參考](https://github.com/publira/publira/blob/main/server/README.md#authentication-jwt-access-tokens) |

主控台的服務權杖`PUBLIRA_WEB_SERVICE_TOKEN`與`PUBLIRA_PLATFORM_SERVICE_TOKEN`不用於整合。每一個都能讀取所有租戶的資料，因此只有[每個密鑰可以放在哪裡](./3-operations/12-security/index.md#每個密鑰可以放在哪裡)中列出的處理程序才持有它們。

### 限制與相容性

| 問題 | 在哪裡查詢 | 涵蓋的內容 |
| --- | --- | --- |
| 一個用戶端或一把金鑰可以發出多少次呼叫？ | [速率限制](./3-operations/9-platform-policies.md#速率限制) | 公開API與API金鑰的限制，以及營運人員如何變更它們 |
| 呼叫公開API的用戶端在升級後還能繼續運作嗎？ | [已安裝的應用程式與公開API](./2-deployments/10-releases.md#已安裝的應用程式與公開api) | 從哪個版本起公開API只會增加，以及在此之前承諾了什麼 |
| 呼叫管理API的系統在升級後還能繼續運作嗎？ | [與前一個版本的相容性](https://github.com/publira/publira/blob/main/proto/README.md#compatibility-with-the-previous-release) | 呼叫或欄位如何分兩個版本完成替換，其中第一個版本會將舊的標記為已淘汰 |
| 邊緣會轉送哪些路徑？ | [路由](./2-deployments/4-edge/index.md#路由) | 送達`publira server`的路徑，以及由邊緣自行回應的路徑 |

## API金鑰與Webhook

兩者都由租戶管理員在租戶主控台中建立，[API金鑰與Webhook](./4-console/10-api-keys-and-webhooks.md)搭配主控台的畫面加以說明。

| 問題 | 在哪裡查詢 |
| --- | --- |
| 具備某個範圍的金鑰可以做什麼？ | [建立金鑰](./4-console/10-api-keys-and-webhooks.md#建立金鑰) |
| 如何傳送金鑰，它的錯誤又代表什麼？ | [發出請求](./4-console/10-api-keys-and-webhooks.md#發出請求) |
| 哪些呼叫會變更作品目錄，又會覆寫什麼？ | [透過金鑰變更作品](./4-console/10-api-keys-and-webhooks.md#透過金鑰變更作品) |
| 有哪些事件，各在什麼時候傳送？ | [事件](./4-console/10-api-keys-and-webhooks.md#事件) |
| 一次傳送的本文與標頭包含什麼？ | [請求本文](./4-console/10-api-keys-and-webhooks.md#請求本文) |
| 如何確認一次傳送來自Publira？ | [驗證傳送](./4-console/10-api-keys-and-webhooks.md#驗證傳送) |
| 什麼時候會重試傳送，如何重新傳送？ | [重試與重新傳送](./4-console/10-api-keys-and-webhooks.md#重試與重新傳送) |
| 為什麼沒有任何內容傳送到我自有網路中的位址？ | [送往自有網路的Webhook](./3-operations/12-security/index.md#送往自有網路的webhook) |
