# EDINET投資家通知の拡張と検証記録

基準は `tomoyuki19920205-design/company-memo-app` の `main`、`178ffad03c8fdea635382d097279a661acdc3182`。2026年12月31日に専用コピーで実装し、GitHub から再取得して同じ SHA を確認した。本番には未適用。

## 利用方法

**通知一覧 → 投資家管理** で共有設定を開く。管理者は名義またはグループを追加できる。グループには名称・区分・優先度を設定し、名義の編集で所属先を選ぶ。個別に停止した名義はグループを再開しても停止のまま。削除したグループと名義の過去のカードは残る。名義として登録していないグループ名・略称は本文の照合に使わない。

`/tdnet-alerts` の全体と `/news` のすべてに共通カードが並ぶ。分類・種別で「投資家」を選ぶと、区分・優先度・条件で絞り込める。会社名、銘柄コード、グループ名、実名義、本人の EDINET コードを検索できる。カードで企業を開き、「書類と照合根拠」で名義別の根拠と保有目的、他の開示との重なり、TOB の比較元を確認する。

## 監視対象と比較の単位

従来の[個人9名](edinet-investors.md)を保持する。本文の照合には該当時点の名義のみを使用し、通知の宛先にはその時点のグループ ID または単独名義 ID を使用する。グループ自体には名義の監視期間を作らない。したがって、新規環境でテーブルの総行数は29、独立した対象は18、照合する名義は20となる。

[金融庁のコード一覧](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip)で11コードと E31109 を確認した。原文の日英併記も別表記として登録した。省略名は照合に使わない。個人の残り8名は氏名一致として扱う。

| 優先度 | グループ | 本人コード | 原文で照合した名称 | 確認書類と提出日 |
|---|---|---|---|---|
| S | ありあけキャピタル | E38244 | ありあけキャピタル株式会社 | [S100ZLJ8](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZLJ8.pdf)（2026-12-07） |
| S | ありあけキャピタル | E38206 | アリアケ・マスター・ファンド ／ Ariake Master Fund | [S100PNOC](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100PNOC.pdf)（2022-11-17） |
| S | 3D Investment Partners | E33309 | 3Dインベストメント・パートナーズ・プライベート・リミティッド ／ 3D Investment Partners Pte. Ltd. | [S100ZR36](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZR36.pdf)（2026-12-28） |
| A | Old Peak Group | E34245 | オールド・ピーク・グループ・リミテッド ／ Old Peak Group Ltd. | [S100WGNO](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100WGNO.pdf)（2025-08-07） |
| A | シルチェスター | E24872 | シルチェスター・インターナショナル・インベスターズ・エルエルピー ／ Silchester International Investors LLP | [S100ZONI](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZONI.pdf)（2026-12-17） |
| A | UGS | E32101 | UGSアセットマネジメント株式会社 | [S100ZKI5](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZKI5.pdf)（2026-12-03） |
| B | ひびき・パース | E34566 | ひびき・パース・アドバイザーズ ／ Hibiki Path Advisors Pte. Ltd. | [S100XGHJ](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100XGHJ.pdf)（2026-01-22） |
| B | ひびき・パース | E41402 | ひびき・パース・アドバイザーズ・エスピーシー ／ Hibiki Path Advisors SPC | [S100ZOWB](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZOWB.pdf)（2026-12-23） |
| B | ストラテジックキャピタル | E27325 | 株式会社ストラテジックキャピタル | [S100PLA9](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100PLA9.pdf)（2022-11-17） |
| B | AVI | E34595 | アセット・バリュー・インベスターズ・リミテッド ／ Asset Value Investors Limited | [S100ZPTV](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZPTV.pdf)（2026-12-25） |
| B | エリオット | E35450 | エリオット・インベストメント・マネージメント・エルピー ／ Elliott Investment Management L.P. | [S100Y53L](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100Y53L.pdf)（2026-05-20） |

### 非配信リプレイ

ローカルに設定済みのサーバー用キーで [EDINET API v2](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140206.pdf) の一覧と本文を取得した。個人2書類とグループ12書類で type 1 と type 5 の計28通りを実行した。書類本文・秘密値は保存していない。比較用に監視開始時点を調整した隔離環境だけを使用した。

- [リンテック S100ZEGG](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZEGG.pdf) は 7966、2026年9月30日、第3位、200万株、3.33%。[第一工業製薬 S100ZDKF](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100ZDKF.pdf) は 4461、片山晃 E31109、11.93% → 13.70%（＋1.77pt）。
- S100PNOC は 8337、E38206 が5.19%、ありあけキャピタル株式会社の行が0.00%。後者は本人コードを割り当てず氏名で一致した。原文の共同保有合計は5.19%。1カードで複数アクティビストの表示なし。
- Old Peak Group Ltd. は S100WGNO の 1827 と [S100Y2FK](https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/S100Y2FK.pdf) の 4417 を別々に処理した。Old Peak Limited は別名に含めなかった。

## 自動試験と判定の限界

| 条件 | 隔離試験の確認点 |
|---|---|
| ① | 5.00%の境界、5.01%、低下後の再突破、本人と共同保有合計の分離 |
| ② | 純投資からの変更、初回、可能性、意向、実施、否定、留保の混在、見出しの除外 |
| ③ | 10%到達と突破、9.80%から20.01%で3ラベル、共同保有者の構成変更と前回不明の抑止 |
| ④ | 同じグループ内の2名義、別グループの新しい組み合わせ、継続・解消・再成立 |
| ⑤ | 両方の登場順、個人同士、同一有報の3対象、245日を超える開示、圏外・訂正・取下げ、所属変更 |
| ⑥ | 開始予定の先行、競合、撤回、自己株、前後・同日・保留、後日判明と既読・星・検出時刻の維持 |

判定の根拠は `edinet_documents.snapshot` と `edinet_events.payload` に保存する。判定バージョンは3。各理由は signals と labels、本人の照合方法・数値・目的原文は members、相手の資料は peers、共同保有合計の比較元は totalBasis、初回5%超は entryDoc に残す。公表後の再判定では初回の initial_tob を保持する。本人の株数・比率を名義数で合算しない。

保有目的は語句による判定であり、曖昧な表現は要確認とする。複数の株式区分を分離できない資料や構造化データのない特殊な訂正も人による確認が必要。5%以下や圏外から全売却を推定しない。

TOB は既存の `tdnet_events` の公表日時・見出し・公式 PDF URL が利用できる開示が対象。対象企業側の「買付者による当社株式…」または買付者側の対象証券コードなど、特定可能な形式だけを受け付ける。原文 PDF 全文の自動判読や新たな全件収集は行わない。開始予定を含め取得済みの先行開示を確認し、判別不能な場合は保留する。2026年12月31日の読取調査では既存イベントの期間は2023年5月24日～2026年12月30日（JST）。「公開買付」を含む21件は自己株式関連と費用開示で、第三者TOBの公表前後は模擬試験のみ。取得元の網羅性は未確認。「TOB公表確認なし」は取得範囲での表示である。

## 導入と復旧

1. [既存手順](edinet-investors.md)に記載の3移行は変更していない。新規は3移行の後、1名版は不足分から、9名版は [追加移行](../migrations/20261231010409_edinet_group_alerts.sql) だけを適用する。適用済みかどうかは移行名でも確認する。旧版のワーカーが動いている場合は、EDINET の監視だけを一時停止して進行中の処理が終了してから切り替える。
2. 検証環境で下記の集計と seed_key ごとの disposition を確認する。手動追加済みの名義、改名、別名、個別停止・削除の履歴を優先し、矛盾時は review のまま原文を確認する。既存データを18件に合わせて削除しない。

```sql
select count(distinct coalesce((identity_data->>'target')::uuid,investor)) as targets,
       count(*) as identities from edinet_periods where until_at is null;
select priority,count(*) from edinet_investors where is_group and status='active' group by priority;
select seed_key,disposition,confirmed_code,evidence_doc from edinet_seed_log order by seed_key;
select last_list,last_processed,issue,tob_checked,tob_issue from edinet_monitor;
```

3. Vercel の company-memo-app の Environment Variables にある既存の EDINET_API_KEY、EDINET_ADMIN_USER_IDS、EDINET_CRON_SECRET、EDINET_ENABLED、EDINET_MONITOR_ENABLED、SUPABASE_SERVICE_ROLE_KEY を使用する。管理者本人が許可済みアカウントであることを確認する。追加の秘密値は不要。EDINET_HISTORY_DAYS は初期値245。設定例は [.env.edinet.example](../.env.edinet.example)。
4. `npm ci` の後に `node --import tsx scripts/edinet-replay.ts` と `node --import tsx scripts/edinet-group-replay.ts` を非配信で実行する。後者はローカルの PGlite に初期登録する。実環境のテーブルは使用しない。
5. 本番反映の承認後、[公開手順](../DEPLOY_RUNBOOK.md) に従い最新 main へ統合し、`npm run check:deploy` と `npm run deploy:prod` を使用する。通知一覧・NEWS、管理者と閲覧者、署名付き check を確認し、監視を再開する。既存の company-viewer-edinet は再登録しない。平日8時30分～18時30分の2分間隔と毎日22時10分（JST）の照合を維持する。連続2回の HTTP 200、last_list の更新、本文取得時の last_processed と要確認件数を別々に確認する。
6. EDINET_ADVANCED_ENABLED=0 を反映して再デプロイすると、新たなグループ通知と追加条件の付与を停止する。既存の個人通知は継続する。恒久的な対象の変更は投資家管理から行う。TDnet の取得エラー時は前回の照合情報を保持し、保有通知を継続して次回再試行する。DB 移行や初期登録履歴を削除しない。

## 2026年12月31日の検証結果

| 実行内容 | 結果 |
|---|---|
| `npm test` | 504件合格。個人9名版とグループ版の隔離 DB、API、抽出・判定を含む |
| `npm run test:news` ／ `node --import tsx --test lib/tdnet-alerts/*.test.ts` | 35件 ／ 58件合格。全体試験と重複 |
| `npm run test:mobile` | Chromium と WebKit の114件合格。初回は Chromium の短い一覧で9枚目が未描画となった。短いリストの描画範囲を調整し全件を再確認。最終変更後に EDINET 8件を再検証 |
| `npm run typecheck -- --incremental false` ／ `npm run build` | 合格。公開設定は隔離用。ブラウザー用成果物に API ホストと秘密変数名の混入なし |
| `npm run check:deploy` | 対象プロジェクトと必須の祖先6件を確認。デプロイは未実行 |

移行は PGlite で再現した。新規環境は18対象・20名義。1名版からは既存1名を保ち8名を補充し、9名版からは既存9名を維持して9グループ・11名義を追加。グループ優先度は S が2、A が3、B が4。標準ケースの保留・重複・再適用時の追加は各0。手動コード競合を作った試験ではその1件を保留した。グループ1件の削除後は17対象、全件削除と再起動・再適用後は0。既読・星・イベント ID を保持した。実サービス上の同時更新負荷は未計測。

本番で読み取り確認したのは**従来の9名版**のみ。監視中9名、同名の定期ジョブは1件。10時18分と10時20分の実行は成功し、同時刻の HTTP 応答は200。10時21分の照会で一覧取得は10時20分04秒 JST、本文処理の最終成功時刻は未記録だった。拡張版の本番移行、管理者本人の実操作、実提出からの遅延、変更後のジョブ連続成功は未確認。
