# Company Viewer の投資家監視

個人9名版から18対象・20名義へ移行する場合は、[グループ版の追加移行・検証記録](edinet-group-alerts.md)も参照してください。下記の既存3移行の後にグループ版の移行を適用します。

## 使い方

機能を有効にすると、通知一覧（`/tdnet-alerts`）の「全体」と NEWS（`/news`）の「すべて」に同じ EDINET カードが並ぶ。「投資家」で絞り込み、銘柄・企業名・投資家名で検索できる。銘柄名で企業詳細を開く。「原文」は金融庁の公開 PDF、「書類と照合根拠」は整理した情報と訂正元を開く。提出日時と検出時刻は別々に JST で表示する。遅延取得分は提出日に並ぶ。「未読」は日付を解除して開く。

通知一覧の分類欄の隣にある「投資家管理」で共有リストを管理する。名前は必須。EDINET コードと別名は任意。管理者以外は閲覧のみ。削除は監視終了を意味し、以前のカードと個人の既読・星は残る。再追加時は同じ ID を使う。時刻は提出分の先頭で比較する。例えば 10時00分20秒に登録した場合、10時00分提出は通知しない。開始前・停止中の書類を後から新着にしないためである。

### 新規環境と移行

| 登録名 | 新規時 | 本人コード |
|---|---|---|
| 片山晃 | 監視中 | E31109（変更報告書で確認） |
| 重田康光 | 監視中 | 未確認、氏名一致 |
| 岩崎泰次 | 監視中 | 未確認、氏名一致 |
| ヨシダトモヒロ | 監視中 | 未確認、氏名一致 |
| 清原達郎 | 監視中 | 未確認、氏名一致 |
| 大田宜明 | 監視中 | 未確認、氏名一致 |
| 新海秀治 | 監視中 | 未確認、氏名一致 |
| 若杉精三郎 | 監視中 | 未確認、氏名一致 |
| 外池榮一郎 | 監視中 | 未確認、氏名一致 |

未確認コードは NULL。氏名一致には同姓同名の可能性がある。NFKC と空白の除去以外の自動名寄せは行わない。本人コードが両方にあり不一致なら除外する。提出者のコードを共同保有者に割り当てない。確証がない漢字表記・異体字・法人名を別名にしない。

旧版で登録した片山晃を維持し、残りは手動登録・旧名・別名・停止・削除を照合して不足分のみ一度だけ追加する。履歴は `edinet_seed_log` に保存する。氏名とコードの矛盾や複数の候補があれば管理画面に要確認と表示する。初期登録時の判定履歴は自動変更しない。管理者が照合根拠を確かめて既存設定を編集し、重複を作らない。必要なら DB 管理者が確認後に該当キーの保留を解消する。同じ移行を再度適用しても初期設定は復活しない。

## 構成と境界

- `lib/edinet/client.ts` と `extract.ts` は EDINET API v2 の一覧、提出本文書 ZIP と CSV ZIP を読み取る。API キーはサーバーだけで使用。取得先は固定し、リダイレクトをたどらない。ZIP をディスクに展開せず、件数・サイズ・パス・CRC を検査する。DTD と外部実体を拒否する。生の HTML は表示しない。
- `model.ts` と `monitor.ts` は監視期間別の照合結果と比較根拠を保持する。大株主の表は当期行に限定し、比較元が完全と判定できない場合は圏外や新登場と断定しない。株数が不明な単元、コードの矛盾、親を確認できない訂正、同時に複数の株式区分が含まれる曖昧な表は推測しない。本人分と共同保有合計は別表示。PDF は人が確認するリンクに限定する。
- `app/api/edinet/route.ts` は Supabase Auth の getUser と既存の allowed_users を照合する。DB は全テーブルで RLS を有効化し、一般クライアントには直接権限を付与しない。管理操作はサーバーの管理者 ID に限定する。既読と星の所有者はセッションから決定する。
- `app/api/edinet/sync/route.ts` はVault に保存した鍵を用いる HMAC 署名付き POST のみ。許容差は60秒で、前回以前の時刻は拒否する。署名対象の check モードは実書類を現在の設定でメモリ内だけで照合する。90秒の排他期限、1実行の作業目安49.5秒、関数上限60秒。EDINET への問い合わせは直列で開始間隔を1.1秒以上空ける。未処理は次回に続ける。新着を優先し、比較用の遡及は余裕のある回に1日ずつ、導入前245日まで。過去分には新着を発生させない。直近と未処理の日付、古い処理済みの日付も再照合する。
- `components/EdinetFeed.tsx` を両画面で使用する。アクティブな画面で60秒ごと、復帰・再接続時に再取得する。仮想リストの識別子には edinet 接頭辞を付ける。NEWS は取得済みの最古のニュースより古い投資家カードを次ページまで保留し、重要度順では格付けのないカードを末尾に置く。TDnet のテーブル、受注情報、配信設定は変更しない。

## 導入順

1. 対象は `tomoyuki19920205-design/company-memo-app`。本番前に [既存の手順](../DEPLOY_RUNBOOK.md) の統合先、必須履歴と Vercel プロジェクトを確認する。並行作業で `loadNewsStream` が `lib/news-api.ts` に移った場合は、既存ソートに加えた `stream_id` 昇順の指定もそちらへ移す。
2. 検証用 Supabase で `migrations/20261230142800_edinet_investors.sql`、`migrations/20261230144654_edinet_watchlist_v2.sql`、`migrations/20261230145814_edinet_signed_ticks.sql` の順に未適用分を適用する。下記の確認 SQL で初期状態と既存設定を照合する。既存テーブルとして `allowed_users.email`、`companies.ticker_code/name_ja/edinet_code`、`auth.users.id` を使う。
3. [設定例](../.env.edinet.example) を参照し、Vercel の company-memo-app → Settings → Environment Variables で対象環境ごとにサーバー設定を登録する。ローカル検証は Git 対象外の環境に限定する。秘密値をログ・コマンド引数・チャットに残さない。
4. サーバーの `EDINET_API_KEY` を設定した隔離環境で `node --import tsx scripts/edinet-replay.ts` を実行する。指定の2書類だけを読み取り、DB に書き込まず実値を確認する。テストデータは本番に入れない。
5. `EDINET_ENABLED=1`、`EDINET_MONITOR_ENABLED=0` で表示と権限を確認する。所有者アカウントで「管理者」表示を確認し、非管理者と未許可アカウントも検証する。運用承認後、本番でも移行・状態確認・実取得・表示確認を順に行い、本番反映には `npm run deploy:prod` のみを使う。
6. Supabase で pg_cron と pg_net の稼働可否と利用上限を確認する。Vault に `edinet_cron_secret` を保管する。Vercel の関数実行時間と利用枠を確認して監視スイッチを有効にし、最後に [定期実行定義](../scripts/edinet-schedule.sql) を適用する。月〜金曜の8時30分から18時30分まで2分間隔、毎日22時10分に照合する。すべて JST。祝日が平日に当たる場合も実行する。提出から2分以内の到達は保証しない。
7. 「投資家管理」で一覧取得、本文成功、滞留時間、未処理・要確認件数を確認する。設定オンだけでは稼働確認にならない。2回以上の定期呼び出し成功と新しい一覧取得時刻を確認する。該当書類のない日に本文成功時刻は進まない。

| 設定名 | 設定内容 |
|---|---|
| EDINET_API_KEY | 金融庁 EDINET API v2 の利用キー |
| SUPABASE_SERVICE_ROLE_KEY | 対象 Supabase プロジェクトのサーバー専用キー |
| EDINET_ADMIN_USER_IDS | 所有者・管理者の Supabase Auth UUID をコンマで区切る。未設定時は全員閲覧のみ |
| EDINET_CRON_SECRET | 32文字以上の独立したランダムな値。Supabase Vault の edinet_cron_secret と一致させる |
| EDINET_ENABLED | 1で閲覧と管理を有効化する |
| EDINET_MONITOR_ENABLED | 1で認証済み定期処理を受け付ける |

既存の公開 Supabase URL・匿名キーは継続利用する。上記の設定を NEXT_PUBLIC 付きで公開しない。

## 確認と復旧

```sql
select s.seed_key, s.original_name, s.disposition, i.name, i.code, i.status, p.since
from public.edinet_seed_log s
left join public.edinet_investors i on i.id=s.investor
left join public.edinet_periods p on p.investor=i.id and p.until_at is null
order by s.seed_key;

select last_list,last_processed,issue,retry_at,cursor_day,history_day
from public.edinet_monitor;
select state,issue,count(*) from public.edinet_documents group by state,issue;
```

- 認証失敗時は6時間、通信障害や流量制限時は段階的に待機する。キーの設定先と対象環境を確認する。書類別に5回失敗した場合や比率を確定できない場合は要確認に残す。原因を直した後、管理者が対象だけを再投入できる。
- 監視のみ止めるには `select cron.unschedule('company-viewer-edinet');` を実行する。監視スイッチも0に戻す。表示まで止める場合は `EDINET_ENABLED=0` を反映する。環境変数変更は Vercel で再デプロイが必要。DB 履歴を削除しない。再開時は最終照合日から分割して追いつく。
- 認証障害の解消後や個別の再解析には、監視停止中に下記のうち必要な SQL だけを実行する。書類 ID は要確認の実際の対象に限定する。

```sql
update public.edinet_monitor set retry_at=null,failures=0 where issue='auth';
update public.edinet_documents set state='pending',due=now(),attempts=0,issue=null
where doc='<対象書類ID>' and state in ('review','retry');
```

## 参照資料

金融庁の[技術資料一覧](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0110.html)、[API 仕様書](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140206.pdf)、[様式コード](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140327.xlsx)、[タクソノミ要素](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/download/ESE140114.xlsx)、[利用条件](https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0030.html)を確認した。DB 権限とスケジュールは Supabase の[Data API の保護](https://supabase.com/docs/guides/api/securing-your-api)と[定期呼び出し](https://supabase.com/docs/guides/functions/schedule-functions)に沿っている。
