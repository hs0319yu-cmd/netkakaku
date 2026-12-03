Yahoo!価格変更アプリ 更新版（P列利益率・値上げ率連動・手動紐づけ対応）

■ 今回の修正
1. Yahoo!元Excel「ヒロヤ」シートのP列「利益率」を商品ごとに取り込み、画面に表示します。
2. 値上げ後価格は、仕入値の上昇率と同じ割合でYahoo!現在価格を上げます。
   計算式：現在Yahoo!価格 × 新仕入値 ÷ 前回仕入値（1円未満は切り上げ）
   例：仕入値が500円→550円なら、Yahoo!価格520円→572円。
3. 画面とCSVは同じ計算関数を使用します。表示価格とCSV価格の不一致を防ぎます。
4. 商品ごとに現在Yahoo!価格、手動変更価格、送料、梱包費、その他経費、手数料率、Yahoo!商品コードを編集して保存できます。
5. 商品名・共通ID・Yahoo!商品コードで検索できます。
6. 楽天データの未照合商品を画面下部に一覧表示し、Yahoo!商品を選択して手動紐づけできます。紐づけは「価格管理_商品紐づけ」シートに保存され、次回以降は楽天商品コードで自動照合します。
7. 仕入値上昇後に、Yahoo!側で値上げ済みの価格を「現在Yahoo!価格」に入力して保存すると、値上げ済みとして候補から外れます。
8. setupPricingDatabase() は不足シート・不足列だけを作成します。既存データは削除しません。

■ 価格計算の考え方
今回のご指定に合わせ、Yahoo!元データP列「利益率」を商品別の基準利益率として表示・保持します。
販売価格は、仕入値が何％上がったかと同じ率で値上げします。楽天の販売価格・経費率をYahoo!に流用しません。
※元ExcelのP列が空欄の商品は利益率を表示できません。元データに販売価格・利益率が存在する商品についてP列の値を表示します。

■ 初回セットアップ（価格管理シートがまだない場合）
1. Apps Scriptの既存プロジェクトを開く。
2. PricingManager.gs をこのZIPのものに置き換える。
3. setupPricingDatabase() を関数一覧から1回実行する。
4. スプレッドシートに次のシートが作成されたことを確認する。
   - 価格管理_商品
   - 価格管理_Yahooコード
   - 価格管理_取込履歴
   - 価格管理_商品紐づけ
   既存の「設定」シートや他の在庫・発注シートは削除・初期化しません。

■ GitHub Pages
- このZIPの index.html をGitHub Pagesの netkakaku/index.html と置き換えてください。
- API URLは現在利用中のものを維持しています。

■ 既存GitHubApi.gsへの追加
GitHubApi_pricing_patch.gs は追加ルートの参考ファイルです。既存のGitHubApi.gs全体をこのファイルで置き換えないでください。
dispatchGitHubApi_ の routes に以下を追加・更新してください。

getPricingProducts: function() { return getPricingProducts(); },
savePricingProduct: function(a) { return savePricingProduct(a[0]); },
importPricingRows: function(a) { return importPricingRows(a[0], a[1], a[2]); },
getPricingChangedProducts: function() { return getPricingChangedProducts(); },
exportPricingChangedCsv: function() { return exportPricingChangedCsv(); },
getPricingMappings: function() { return getPricingMappings(); },
savePricingMappings: function(a) { return savePricingMappings(a[0]); },

mutatingMethods に以下を含めてください。
'savePricingProduct','importPricingRows','savePricingMappings'

変更後、既存ウェブアプリのデプロイを「新バージョン」で更新してください。既存URLは維持します。

■ 取込順序
1. Yahoo!商品データを登録（最初に1回。再取込しても既存の手動設定を不用意に上書きしません）。
2. 楽天データで仕入値を更新。
3. 未照合商品が表示されたらYahoo!商品を選択し「紐づけを保存」。
4. 値上げ候補を確認し、必要に応じて手動変更価格を入力して保存。
5. Yahoo!変更商品CSVを出力。

■ 注意
- このZIPは更新ファイルです。GitHubやApps Scriptへのアップロード・デプロイは実行していません。
- 対象Excelは現状「ヒロヤ」シートです。
- 初回作業前にApps Scriptプロジェクトとスプレッドシートをバックアップしてください。
