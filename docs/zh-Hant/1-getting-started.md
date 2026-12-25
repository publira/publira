---
title: 快速入門
description: Publira是什麼、由誰營運，以及該從哪裡開始閱讀。
published: 2026-11-03
updated: 2026-12-25
source_updated: 2026-12-25
---

Publira是讓出版社以自有品牌經營的漫畫販售與發行平台。出版社與編輯將從作者處取得的作品，登錄為由頁面圖片組成的系列與章節，讀者則在網頁或行動應用程式上購買並閱讀。Publira是開放原始碼軟體，設計為能在一般的基礎設施上執行，因此安裝實例不會綁定於特定的雲端供應商。

## 這些頁面的讀者

這些頁面是寫給營運Publira安裝實例的人：負責部署並維持其運作的營運人員，以及從主控台設定網站的出版社工作人員。每一頁回答一項工作或一個問題，並依照您可能遇到的順序排列。

如果您出版漫畫，並且還在考慮是否以Publira經營網站，請在閱讀任何安裝說明之前先閱讀[給出版社](./7-publishers.md)。它說明自有的網站與應用程式需要什麼、外部營運人員可以為您做什麼，以及要與對方約定什麼。

如果您還在考慮是否採用Publira，請閱讀[採用Publira之前的常見問題](./8-faq.md)。它回答大家最先提出的問題：授權條款允許什麼、誰可以執行安裝實例、哪些費用會持續產生，以及更換營運人員時可以帶走什麼。

如果您想修改Publira本身，請改從儲存庫開始。[CONTRIBUTING.md](https://github.com/publira/publira/blob/main/CONTRIBUTING.md)說明了儲存庫的結構、工具鏈，以及提取要求（pull request）的審查方式。

如果您懷疑發現了安全漏洞，請依照[安全性政策](https://github.com/publira/.github/blob/main/SECURITY.md)所述私下回報，絕不要在公開的Issue中回報。其他問題請以英文在維護該內容的GitHub儲存庫中提出Issue：

- Publira的行為，或這些頁面的內容（任何語言）：[publira/publira](https://github.com/publira/publira/issues)。
- 文件網站如何呈現這些頁面，例如導覽或語言選單：[publira/website](https://github.com/publira/website/issues)。
- 在Publira之外單獨使用的函式庫：該函式庫自己的儲存庫，例如[publira/comic-viewer](https://github.com/publira/comic-viewer/issues)。

[Where to open an Issue](https://github.com/publira/publira/blob/main/CONTRIBUTING.md#where-to-open-an-issue)（英文）說明如何分辨這些情況，以及回報時該寫些什麼。

## Publira安裝實例提供的服務

一個安裝實例可服務一家或多家出版社，每一家稱為一個租戶。每個租戶都會得到：

- 一個位於自有網域上的公開網站，讀者在此瀏覽作品目錄、登入並閱讀。
- 一個位於另一個主機名稱上的主控台，出版社的工作人員在此管理作品、章節、讀者與網站設定。

選用的平台主控台讓營運人員能從瀏覽器管理所有租戶。若不使用它，營運人員則透過`publiractl`命令列管理安裝實例。

## 接下來

- [部署](./2-deployments/index.md)說明安裝實例由哪些部分組成，以及如何讓它開始提供服務。
- [營運](./3-operations/index.md)說明安裝實例開始提供服務後的營運工作：新增租戶、授予其工作人員存取權，以及平台主控台的營運人員。
- [租戶主控台](./4-console/index.md)說明出版社工作人員用來經營網站的主控台，並從[發布作品](./4-console/1-catalog/index.md)開始：系列、其章節，以及系列所掛名的書系與作者。
- [行動應用程式](./5-mobile-app/index.md)說明如何建置租戶自有的iOS與Android應用程式，並在App Store與Google Play上架。
- [參考](./6-reference.md)在您只想查一個問題時指出該看哪裡：命令的旗標、環境變數、API的呼叫或Webhook的簽章。
