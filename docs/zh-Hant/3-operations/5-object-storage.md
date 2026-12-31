---
title: 物件儲存
description: 選擇保存所有上傳圖片的儲存貯體、Publira登入它的方式，以及圖片的傳送與快取方式。
published: 2026-11-03
updated: 2026-12-31
source_updated: 2026-12-31
---

安裝實例保存的每一張圖片——封面、章節頁面、作者照片、各租戶的標誌——都存放在所有租戶共用的同一個儲存貯體中：相容S3的儲存貯體，或透過Cloud Storage本身API存取的Google Cloud Storage儲存貯體。這個儲存貯體是由`publiractl setup`儲存的。本頁說明它的每一項設定、如何測試、日後如何變更，以及儲存的圖片如何送達讀者。

本頁的`publiractl`指令都只寫出指令本身；請依照[平台主控台與publiractl](./1-platform-console.md#在兩者之間選擇)所述的方式執行，將`PUBLIRA_PLATFORM_DB_URL`設為`publira_platform`的連線，並使用與各處理程序相同的`PUBLIRA_SECRET_ENCRYPTION_KEYS`和`PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`。所有旗標都列在[`publiractl`參考文件](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#storage)中。

## 儲存貯體

Publira不會建立儲存貯體。請先在服務商那裡建立一個空的儲存貯體，並授予Publira所用的認證資訊在其中上傳、讀取、列出和刪除物件的權限。不需要將儲存貯體設為公開：讀者從不直接從它取得檔案。

這些設定指定儲存貯體及其連線方式：

| 設定 | `publiractl storage set` | 平台主控台 |
| --- | --- | --- |
| 使用相容S3的儲存服務 | `--backend s3`，或不指定`--backend` | **儲存服務**下的**相容S3的儲存空間** |
| 儲存貯體的名稱 | `--bucket` | **儲存貯體** |
| 它的區域 | `--region` | **區域** |
| Amazon S3以外的儲存服務的位址 | `--endpoint` | **端點** |
| 在URL路徑而非主機名稱中指定儲存貯體 | `--force-path-style` | **使用路徑樣式存取** |
| 可讀取已儲存物件的URL | `--public-base-url` | **公開基礎URL（選填）** |

![物件儲存表單中從「儲存貯體」到「使用路徑樣式存取」的部分：「儲存貯體」、「區域」、「公開基礎URL（選填）」，以及「相容S3服務商的選項」下的「端點」和「使用路徑樣式存取」。](./object-storage-bucket.png)

若儲存貯體位於Amazon S3，只需填寫儲存貯體及其區域，其餘留空。

若是其他相容S3的儲存服務——Cloudflare R2、MinIO、RustFS或服務商提供的物件儲存——請將其S3 API位址填為端點，並在服務商要求時開啟路徑樣式存取，大多數自架的儲存服務都有此要求。沒有區域概念的儲存服務仍需填入區域值；請填入其文件建議的值，若沒有建議則填`us-east-1`。

公開基礎URL請留空。無論它填了什麼，圖片一律經由`publira server`傳送，如[圖片如何送達讀者](#圖片如何送達讀者)所述。

## 認證資訊

Publira對儲存貯體的每個請求都會以下列兩種方式之一簽署。

**與設定一併儲存的存取金鑰**：由服務商核發的存取金鑰ID及其私密存取金鑰。私密金鑰以安裝實例的加密金鑰加密保存，因此每個存取儲存貯體的處理程序都必須以這些金鑰執行，且一旦儲存便不會再顯示。這是Amazon S3以外的儲存服務的一般選擇，也是處理程序沒有自身認證資訊的安裝實例唯一的選擇。

**各處理程序自行取得的認證資訊**，不儲存任何金鑰。各處理程序以AWS SDK本身的方式簽署：環境中的`AWS_ACCESS_KEY_ID`和`AWS_SECRET_ACCESS_KEY`、Web身分權杖，或其所在機器的執行個體角色。在AWS上，這能讓所有長期有效的密鑰都不進入資料庫，但`publira server`、`publira worker`以及您執行的`publiractl`都需要這份認證資訊：伺服器會上傳和讀取圖片，worker會刪除不再使用的圖片，而`publiractl storage test`也會進行簽署。

在平台主控台中，**認證資訊**以**使用存取金鑰**和**使用各伺服器本身的認證資訊**提供這兩種方式。使用`publiractl storage set`時，指定`--access-key-id`即會儲存金鑰，私密金鑰可以用`--secret-access-key-file`從檔案讀取、用`--secret-access-key-stdin`從標準輸入讀取、從遮蔽輸入的提示讀取，或在平台只能以環境變數設定密鑰時，用`--secret-access-key-env`從環境變數讀取；指定`--access-key-id ""`則會以各處理程序本身的認證資訊簽署，並移除已儲存的金鑰。

![「認證資訊」：「使用各伺服器本身的認證資訊」和「使用存取金鑰」，各自附有說明。](./object-storage-credentials.png)

## Google Cloud Storage

在Google Cloud（Cloud Run、GKE或Compute Engine）上的安裝實例，可以將圖片存放在Cloud Storage儲存貯體中，並透過Cloud Storage本身的API存取，以服務帳戶而非HMAC金鑰簽署。請在想要存放圖片的位置建立儲存貯體，並將該儲存貯體上的Storage Object User角色（`roles/storage.objectUser`）授予Publira簽署所用的服務帳戶，這個角色允許上傳、讀取、列出和刪除物件。

| 設定 | `publiractl storage set` | 平台主控台 |
| --- | --- | --- |
| 以Cloud Storage作為儲存空間 | `--backend gcs` | **儲存服務**下的**Google Cloud Storage** |
| 儲存貯體的名稱 | `--bucket` | **儲存貯體** |
| 可讀取已儲存物件的URL | `--public-base-url` | **公開基礎URL（選填）** |

Cloud Storage儲存貯體沒有需要設定的區域、端點或路徑樣式，也沒有存取金鑰：與`--backend gcs`一起指定`--region`、`--endpoint`、`--force-path-style`和存取金鑰的旗標都會被拒絕；在平台主控台選擇**Google Cloud Storage**後，這些欄位會從表單中移除。和其他儲存貯體一樣，公開基礎URL請留空。

Publira對送往儲存貯體的每個請求都以服務帳戶簽署，方式有兩種。

**各處理程序自行找到的認證資訊**，不儲存金鑰。各處理程序像Google用戶端程式庫單獨使用時一樣，透過應用程式預設憑證（ADC）簽署：附加到Cloud Run服務的服務帳戶、透過工作負載身分聯盟使用的GKE工作負載服務帳戶、Compute Engine執行個體的服務帳戶，或`GOOGLE_APPLICATION_CREDENTIALS`指向的金鑰檔案。這樣任何地方都不會儲存長期有效的金鑰，因此在Google Cloud上通常選擇這個方式。和S3儲存空間一樣，`publira server`、`publira worker`以及你執行的`publiractl`都需要該認證資訊。

**隨設定儲存的服務帳戶金鑰**：Google Cloud為服務帳戶核發的JSON金鑰檔案。以`--service-account-key-file`從檔案讀取，以`--service-account-key-stdin`從標準輸入讀取；在只能以環境變數設定機密的平台上，以`--service-account-key-env`從環境變數讀取。它不會在提示中詢問。和私密存取金鑰一樣，它以安裝實例的加密金鑰加密儲存，儲存後不會再顯示。只接受`service_account`類型的金鑰。

在平台主控台的**認證資訊**中，這兩種方式顯示為**使用各伺服器本身的Google認證資訊**與**使用服務帳戶金鑰**。金鑰是在**服務帳戶金鑰**中選擇JSON金鑰檔案來指定；儲存後顯示為**已儲存（隱藏）**，選擇**替換金鑰**即可換成新檔案。

![在儲存服務中選擇了Google Cloud Storage的物件儲存表單：包含儲存貯體、公開基礎URL（選填）和認證資訊，認證資訊中選擇了使用服務帳戶金鑰，並有選擇服務帳戶金鑰檔案的欄位。](./object-storage-cloud-storage.png)

使用`publiractl`時：

```bash
publiractl storage set --backend gcs --bucket publira-images
publiractl storage test
```

省略金鑰的旗標時會保留已儲存的金鑰，沒有已儲存的金鑰時，各處理程序會以自己的認證資訊簽署；`--no-service-account-key`會刪除已儲存的金鑰。`publiractl setup`接受相同的金鑰旗標。`--create-bucket`只建立S3儲存貯體：Cloud Storage儲存貯體請自行建立在想讓Google存放的位置。

## 測試連線

測試會上傳一個小物件、讀回、列出，然後刪除它，這涵蓋了Publira對儲存貯體所做的一切操作，並回報這四個步驟各自的結果。

- 在平台主控台中，**儲存**下的**測試連線**會在儲存前測試表單中的值。測試從`publira server`執行。
- `publiractl storage test`會從`publiractl`執行的位置測試已儲存的設定，並在某個步驟失敗時以`1`結束。

失敗時會指出是哪個步驟以及原因：儲存服務拒絕了認證資訊、金鑰缺少某項操作的權限、在該名稱、區域和端點下找不到儲存貯體，或無法連線到端點。由於主控台的測試和指令在不同的機器上執行，若防火牆只允許其中一方連線到儲存服務，就會出現一方測試通過、另一方失敗的情況；必須能連線到儲存服務的是`publira server`和`publira worker`。

![連線測試失敗：「上傳」因找不到儲存貯體而失敗，「讀取」、「列出」和「刪除」未執行。](./object-storage-connection-test.png)

## 變更設定

### 從平台主控台

在側邊欄的**外部服務**下選擇**儲存**。畫面會顯示已儲存的設定，已儲存的私密金鑰或服務帳戶金鑰顯示為**已儲存（隱藏）**。變更值後，選擇**測試連線**，再以**儲存儲存設定**儲存。若要使用另一組存取金鑰，請選擇**替換存取金鑰**，並同時輸入存取金鑰ID和私密金鑰；已儲存的私密金鑰只與儲存時的ID搭配使用。若要使用另一把服務帳戶金鑰，請選擇**替換金鑰**，再選擇新的金鑰檔案。

![已儲存存取金鑰的「認證資訊」：「使用存取金鑰」、「存取金鑰ID」、顯示為「已儲存（隱藏）」的私密金鑰與「替換存取金鑰」、連線測試，以及「儲存儲存設定」。](./object-storage-saved-access-key.png)

在**儲存服務**中選擇另一種儲存空間並儲存，會替換整份設定：儲存時只保留所選儲存空間使用的值，另一種儲存空間已儲存的金鑰或私密金鑰會被刪除。

營運人員或超級管理員可以測試連線並儲存；此畫面對稽核員是唯讀的。

### 從publiractl

```bash
publiractl storage set \
  --bucket publira-images \
  --region ap-northeast-1 \
  --access-key-id AKIA... \
  --secret-access-key-file /run/secrets/aws-secret-access-key
publiractl storage test
publiractl storage show
```

`storage set`會將所給的旗標儲存到已儲存的設定上，並保留其他所有設定，因此只需指定要變更的項目。空值會清除其設定，例如`--public-base-url ""`；`--force-path-style=false`則會改回在主機名稱中指定儲存貯體。已儲存的私密金鑰會與儲存時的存取金鑰ID一起保留；已儲存的服務帳戶金鑰會一直保留，直到提供另一把金鑰，或以`--no-service-account-key`刪除為止。指定另一個`--backend`時，已儲存的儲存空間的設定一律不會保留，與在平台主控台中選擇另一種儲存空間相同。若在`storage set`讀取設定之後有其他人儲存了設定，它不會儲存任何內容，並會告知這一點；請再次執行，將您的旗標套用到對方儲存的設定上。

### 變更何時生效

每個處理程序每30秒重新讀取一次設定，因此儲存後30秒內即會套用到所有處理程序，無須重新啟動。每次儲存和每次測試都會記錄在**稽核記錄**中。

### 遷移到另一個儲存貯體

儲存新的儲存貯體並不會複製任何內容到其中。目前已上傳的圖片會留在舊的儲存貯體，而安裝實例會到新的儲存貯體中尋找，但它們並不在那裡。請在儲存前先保持鍵值不變地複製物件，然後儲存，再複製一次，以補上第一次複製期間上傳的內容。使用AWS CLI或服務商的同等工具：

```bash
aws s3 sync s3://publira-images s3://publira-images-new
publiractl storage set --bucket publira-images-new
aws s3 sync s3://publira-images s3://publira-images-new
```

對於Cloud Storage儲存貯體，`gcloud storage rsync --recursive gs://publira-images gs://publira-images-new`的作用和`aws s3 sync`相同。在相容S3的儲存空間和Cloud Storage之間遷移，和其他遷移沒有不同：保持鍵不變複製物件，再以對應的`--backend`儲存新的儲存空間。

儲存之後，安裝實例不會再碰觸舊的儲存貯體。請保留它，直到安裝實例已從新的儲存貯體提供服務一段時間，再自行刪除。

### 輪替存取金鑰

請向服務商核發新的金鑰，以`storage set`或**替換存取金鑰**儲存並測試，然後才撤銷舊金鑰。處理程序會在儲存後30秒內改用新金鑰，因此太早撤銷舊金鑰，會留下一段上傳和讀取圖片失敗的空窗期。在改用之前開始的處理（例如多頁上傳）會一直使用舊金鑰直到完成，因此也請等它結束。已儲存的服務帳戶金鑰也以同樣方式輪替：為服務帳戶建立新金鑰，以`storage set --service-account-key-file`或**替換金鑰**儲存並測試，然後刪除舊金鑰。

## 圖片如何送達讀者

讀者的瀏覽器和應用程式會從租戶本身主機名稱下的`/images`取得圖片，邊緣會將這些請求送往`publira server`，如[路由](../2-deployments/4-edge/index.md#路由)所要求。伺服器對每個請求會：

1. 確認讀者可以檢視該圖片。章節頁面只會顯示給該章節對其免費、或已解鎖該章節的讀者，未發布章節的頁面則只會在主控台中顯示給租戶的工作人員。
2. 從儲存貯體讀取原圖，縮小成頁面要求的尺寸，產生JPEG或PNG。啟用[`image-processor`](../2-deployments/2-installing.md#使用image-processor的圖片處理服務)後，縮小由該處理程序完成，它也會將圖片轉換為WebP與AVIF中瀏覽器接受的格式，檔案更小。如果瀏覽器兩種格式都不接受，圖片則仍為JPEG或PNG。
3. 將轉換結果保存在轉換快取中，使下一次以相同尺寸請求相同圖片時，不必再讀取儲存貯體或重新轉換。
4. 在將章節頁面傳送給讀者前加以加密，讓瀏覽器收到的不是可以儲存並在別處開啟的圖片檔案。封面、標誌和其他圖片則按原樣傳送。

因此，儲存貯體不需要公開存取、前面不需要CDN，也不需要預先製作轉換後的副本。儲存貯體中，每張上傳的圖片以幾種尺寸保存；如果這些圖片由[`image-processor`](../2-deployments/2-installing.md#使用image-processor的圖片處理服務)產生，HDR或使用Display P3等廣色域的章節頁面、封面圖與橫幅還會另外保存一份保留原有色彩的母版，最大20 MiB。

### 轉換快取

轉換快取保存在以`PUBLIRA_REDIS_URL`提供給`publira server`的Valkey或Redis伺服器中，由伺服器的所有執行個體共用。若未提供，則保存在各執行個體的記憶體中，這在單一執行個體下可行，但每增加一個執行個體，就會讓每張圖片再被轉換一次。

轉換後的圖片會保存一小時，除非`publira server`上的`PUBLIRA_IMAGE_CACHE_TTL`另有指定，其值為`6h`這樣的時間長度或秒數。時間較長會減少讀取儲存貯體和轉換的次數，代價是Valkey的記憶體；較短則相反。每個圖片回應都帶有`X-Publira-Image-Cache: hit`或`miss`，可看出快取是否發揮作用。

其他圖片相關變數，請參閱[`publira server`參考文件](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md#image-delivery)。
