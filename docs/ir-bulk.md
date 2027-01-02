# Company Viewer のローカルIR収集

Windowsの現ユーザー専用。精読タスク、Webアプリ、本番DB、日次・毎時の登録から独立している。ログオン中はCodexを閉じても動く。再起動後は同じユーザーのログオンを待つ。スリープ中やログオフ中には動作せず、復帰後に続きから実行する。

## 実行場所と保存先

リポジトリ company-memo-app から実行する。隣の非同期・非公開フォルダ ../ir-bulk/ に runtime、catalog.sqlite、objects、reports、input、handoff がある。既存の tdnet-production/state/data/docs と公式リンク索引は読み取りのみ。既存原本を複製せず、パスとハッシュを参照する。既存のAI用キャッシュは scratch/discovery/reading のまま使う。これらをGitやクラウドへ追加しない。新規構築時は承認済みの銘柄・URL一覧を input に用意してから初回だけビルド・棚卸しする。

```powershell
node scripts/ir-bulk/build.mjs
Push-Location ../ir-bulk
node runtime/main.mjs inventory
Pop-Location
$pw='C:/Program Files/PowerShell/7/pwsh.exe'
$runner='../ir-bulk/runtime/launch.ps1'
& $pw -NoProfile -NonInteractive -File $runner plan
& $pw -NoProfile -NonInteractive -File $runner status
& $pw -NoProfile -NonInteractive -File $runner verify
& $pw -NoProfile -NonInteractive -File $runner export
& $pw -NoProfile -NonInteractive -File $runner lookup --ticker 6769 --kind briefing --period 2025-09 --count 3
& $pw -NoProfile -NonInteractive -File $runner run --network on --kind briefing --ticker 7646 --from 2026-09 --to 2026-09 --count 1 --seconds 25 --mib 22
& $pw -NoProfile -NonInteractive -File scripts/ir-bulk/schedule.ps1 status
```

Node 24、PowerShell 7、既存lockfileのesbuild・htmlparser2・pdfjs-dist 5.4.624・@napi-rs/canvas 0.1.100を使用。専用実行時は固定ビルドと必要なPDF依存物だけ。起動時に環境を消し、OSのパス・ユーザーホーム・一時ディレクトリだけを渡す。Nodeは低優先度。対話起動でも launch.ps1 を使う。作業中にビルドを差し替えない。認証情報もAIモデルも不要。

input の各行はJSON。firms は ticker,company,sector,stage、queue は ticker,title,url,revision,published、ledger は t,files（18桁のTDnet番号又は既存のURL識別子をカンマ区切り）、old は ticker,url,digest,pages、fiscal は p（対象月）,ts（コードのカンマ区切り）。これらは承認済みの読取スナップショットで、本番の変更をリアルタイムには反映しない。入力更新時は再取込。既存端末の公開索引2種は更新時に読み直す。書込中の索引は見送り、既存のキューで続行。未検証の新規上場や旧名、変則期、不確定な掲載日は保留する。

## 定期実行と停止

CompanyViewer-IR-Bulk-v1 は現在のユーザーの Interactive・Limited、ログオン時と10分ごと、起動重複は無視。最大30社・180秒・110MiB、タスク上限6分。スケジュールの初回登録だけ schedule.ps1 install を使う。同名異設定なら変更しない。既存精読を止めない。下の操作はそれぞれ独立して実行する。

```powershell
& $pw -NoProfile -NonInteractive -File $runner pause
& $pw -NoProfile -NonInteractive -File $runner resume --network on --seconds 180 --count 30 --mib 110
& $pw -NoProfile -NonInteractive -File scripts/ir-bulk/schedule.ps1 uninstall
```

pause は追加収集だけを止め、次の起動でも維持。解除が必要な場合は pause 後に完了を待ち、uninstall のみを使う。タスク定義が一致する場合だけ解除する。履歴・原本は残す。途中終了時は次回に収集側の期限切れロックだけを回収し、1件単位で再開する。個別の承認拒否は再送しない。1813と132Aは拒否・失敗の調査待ちとして保留。

## 判定と制限

- network は既定off、on で手元優先と公式IR、only で公式IRだけ。kind は index、briefing、qa、plan、earnings、correction、revision、monthly、return、change。対象月があればその月、なければ日付で期間を絞る。id は登録済みの識別子のみ。任意URLの引数はない。
- 既存の自社公式確認済みアクティブなIR一覧、同一HTTPSホスト上の掲載先のみ。robotsと個人利用条件・自動取得禁止表示を検査。転送、外部ホスト、規約不明、拒否は見送り。条件の機械判定は法的な許諾の保証ではない。ライセンスや利用条件変更に注意。JPX/TDnetへの一括通信はしない。既存の公式取得処理は従来どおり。
- 全体3通信、同一ホスト1通信・3.2秒間隔、抽出1並列。過去24時間の通信量512MiB・2,400リクエストを上限に余裕を取る。失敗時は最大サイズを通信量に算入する場合がある。429/503はRetry-After優先、障害は計3回まで。404は同一URL再試行をせず一覧再点検を待つ。403はホストを停止。過負荷、精読ファイル更新直後、空き不足は収集側が譲る。
- PDF 12MiB・80ページ、本文10MiB、4GiB合計、2GiB空き、AI用512MiBと進行中の余裕を確保。外部の既存保管庫はそのまま参照。容量が近づけばPDFを抑制、索引も安全に書けなければ待機。自動削除なし。日次6MiBに変更なし。
- reports/summary.json に台帳外の種別・対象月、8暦四半期と8決算期を分離して出す。発表期・公表日の推定を含む。未発見には非公表・上場前の可能性も含む。8期の観測枠数は必要資料数ではない。複数期を一つの表紙から一意に決められない場合は原典確認が必要。候補は candidates.ndjson、不足・除外は gaps.ndjson。既存の経路へは個別の予約と一致したものだけ。lookup は最大5件。企業IRのURLが候補にあっても本番の証拠要件を拡張しない。
- 既存の台帳と本番実績は独立して照合する。handoff の利用記録だけでは精読済みに数えない。AIの残量取得、予約、登録、計測は既存の定期処理が行う。自動で大量登録する処理はない。

## 追加権限が必要な差分

maintenance/ir-inbox-proposal.sql は隔離試験専用の未適用案。新規 cv_discovery.ir_candidate_v1 と import_ir_candidates_v1(jsonb) に限る。監査済みの担当経路からURL・銘柄・決算対象月・種別・頁数・SHA-256だけを保留箱に追記。1回25件・50KiB、24時間100件・200KiB相当までの入力、各2KiB以下。物理DBの管理領域・索引は別。銘柄とハッシュ一致は無視、同一URLの新版は別行。RLS有効、実行者権限、匿名・一般・サービス・PUBLICに権限なし。既存テーブルへの影響0件。呼出停止だけで中断できる。承認があるまで本番適用・送信をしない。閲覧拡大や本番の精読対象への自動昇格も含まない。
