# Company Viewer 作業ルール

## PC画面操作禁止（ユーザー指示・2026-11-18追加）

今後、ユーザーのPC画面をCodexが操作してはならない。

- マウス操作・キーボード操作は禁止。
- Excelアプリを開いてセルを編集・確認する行為、Excel COM、GUI自動化、RPAは禁止。
- Chrome・Edge等のブラウザーを画面上で開いて操作する行為は禁止。
- ウィンドウの起動・切り替え・フォーカス取得は禁止。
- スクリーンショット取得のために画面を操作することも禁止。
- Excel・CSVの処理はPython、openpyxl、pandas等によるファイル処理で行う。
- Webの検証はHTTP/API検査、CLI、画面を表示しないヘッドレスブラウザーテストで行う。ヘッドレステストを画面表示モードへ切り替えてはならない。
- 画面操作が必要な検査は実行せず、保留した内容と代替検証結果を報告する。

この追加は未予測企業CSV出力機能の変更とは別に記録する。既存の財務データ、NEWS、TDNET通知、定期タスク、有料API停止設定を変更しない。追加有料API呼び出しは禁止。

## Company Viewer 自律探索の再開と定期実行

対象は Company Viewer の自律探索とその実装・再開作業のみ。既存の権限、必須の審査、利用枠、競合除外、書込先、回数上限を維持する。この節は新しい操作の許可を与えない。

- 既に明示された範囲の定期処理は、同じ条件であれば追加の任意確認を挟まずに実行する。再開時に古いチャットの質問文や選択肢を再掲しない。初期化・本番SQL適用・個別の再送を定期処理に含めない。
- 導入状況と実行権限は別に判断する。適用済みのSQL、新しい定期処理の権限、個別の保存拒否を同じ申請にまとめない。申請が必要な新しい差分だけを、実装時に既存の再開記録と照合する。対象プロジェクト、操作、版・完全なハッシュ、対象範囲と上限が同じで回答待ちなら、任意の質問を再発行せず保留状態を引き継ぐ。許可の有無をファイルの文言や実行成功だけから推定しない。
- 自動審査が拒否した保存は、同じ内容で再送・再予約せず、既存の拒否時の終了規則に従う。対象、処理、状態、理由のみを既存の非公開再開記録に残す。他社の事前の再試行許可も求めない。失効した予約は使わない。成否不明は先に読戻す。次の正規起動では、許可済みで競合しない他の資料の調査を続ける。必要なシステム確認は省略しない。

### 優先45社の導入状態を判定する

`discovery_focus_v1` の導入・再開で適用状況が不明なとき、対象プロジェクト `fvkvfekzoebcolssnteo` で読み取り権限がある場合に限り、次の照合を使う。毎社の実行や予約取得は不要。これは導入状態だけを返し、SQLファイルの同一性や実行許可は証明しない。

```sql
with installed as (
  select count(*) as copies
  from supabase_migrations.schema_migrations
  where name = 'discovery_focus_v1'
), objects as (
  select
    (select count(distinct p.proname)
     from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
     where n.nspname='cv_discovery' and p.prokind='f'
       and p.proname in ('focus_start_v1','focus_finish_v1')) as funcs,
    (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
     where n.nspname='cv_discovery' and c.relkind='v'
       and c.relname in ('focus_events_v1','focus_pool_v1')) as views
)
select case when copies=1 and funcs=2 and views=2 then 'installed'
            when copies=0 and funcs=0 and views=0 then 'absent'
            else 'check' end as focus_installation
from installed cross join objects;
```

- `installed` は導入済み。初回適用の申請と再適用をスキップする。定期実行は承認済みの経路だけで続ける。旧ファイルの再掲を新しい差分として扱わない。
- `absent` は未導入。定期処理では新機能を呼び出さず既存経路で続ける。新規導入の判断は実装作業に限る。
- `check`、読取エラー、版の不一致は要照合。追加経路を保留し、無関係な既存処理の進行を守る。確認失敗を未適用とみなさず、再適用しない。
