# tech-blog

Zenn と Qiita の記事を管理するリポジトリです。新しく書く記事は `articles/` に Zenn 形式で作成すると、`main` マージ時に Zenn と Qiita へ同時に公開されます。

## Qiita と Zenn への同時公開フロー

### 初回セットアップ

1. **Zenn GitHub 連携**: [Zenn のデプロイ設定](https://zenn.dev/dashboard/deploys) でこのリポジトリの `main` ブランチを連携します。
2. **Qiita トークン**: [Qiita のアプリケーション設定](https://qiita.com/settings/applications) で `read_qiita` と `write_qiita` を付けた個人用アクセストークンを発行し、GitHub の **Settings → Secrets and variables → Actions** に Secret `QIITA_TOKEN` として登録します。
3. **Actions の PR 作成権限**: GitHub の **Settings → Actions → General → Workflow permissions** で **Allow GitHub Actions to create and approve pull requests** を有効にします。

### 記事の作成と公開

1. 作業ブランチを作成し、`npm ci` を実行します。
2. `npm run new:article -- --slug <12〜50文字の英小文字・数字・ハイフン・アンダースコア>` で `articles/<slug>.md` を作成します。
3. `npm run preview:zenn` で表示を確認し、公開準備ができたらフロントマターを `published: true` に変更します。
4. `npm run validate` で形式チェックを行い、`main` 向けの PR を作成します（PR 上でも `Validate articles` ワークフローが自動実行されます）。
5. PR を `main` にマージすると、以下が同時に実行されます。
   - **Zenn**: GitHub 連携により `articles/<slug>.md` が自動で公開・更新されます。
   - **Qiita**: GitHub Actions の **Publish articles** が `scripts/sync-zenn-to-qiita.mjs` で `public/<slug>.md` を生成・更新し、Qiita CLI で投稿・更新します。
6. Qiita 公開後、生成・更新された `public/<slug>.md`（記事 ID や更新日時を含む）が `qiita/publish-metadata` ブランチの PR として作成されます。差分を確認して `main` にマージしてください。

### フロントマターのオプション（Qiita 向けカスタマイズ）

`articles/<slug>.md` では通常の Zenn フロントマターに加え、必要に応じて以下を指定できます。

- `qiita: false`: Zenn のみに公開し、Qiita へは変換・投稿しない
- `qiita_tags: ["AWS", "GitHubActions"]`: 未公開またはブラウザから未同期の記事で、Qiita 側のタグ表記を Zenn の `topics` と分けたい場合に指定（最大 5 個）
- `qiita_organization: works-hi`: Qiita の Organization を記事単位で上書きしたい場合に指定（未指定時は `crosspost.config.json` の `defaultOrganization` を使用）
- `qiita_private: true`: Qiita に限定共有記事として投稿したい場合に指定

Zenn 固有記法（`:::message`、`:::message alert`、`:::details`、`@[card](...)`、`/images/...`）は Qiita 向け変換時に自動変換されます。

### Qiita のみの既存記事の更新

既存の `public/*.md` を直接編集して `main` にマージした場合も、従来どおり **Publish articles** が Qiita へ更新を反映します。下書きを Qiita の公開対象から外すには `ignorePublish: true` を設定してください。

### 公開後に書き戻しが失敗した場合

Actions のログに `Posted` がある場合は、その記事 ID を控えます。**Actions → Publish articles → Run workflow** で `main` と `sync` モードを選び、`recover_article` に `ファイル名（拡張子なし）=Qiitaの記事ID` を指定します。`sync` は Qiita から記事を取得し、差分を確認するための PR を作成します（このモードでは Qiita への投稿は実行されません）。

### Qiita のブラウザで変更したタグ・アドベントカレンダーの取り込み

**Sync Qiita browser metadata** は毎日 09:00・21:00（日本時間）を目安に実行されます。**Actions → Sync Qiita browser metadata → Run workflow** で `main` を選べば手動でも実行できます。既存の `QIITA_TOKEN`（参照には `read_qiita` が必要）と、初回セットアップの Actions の PR 作成権限を使います。

記事 ID が `public/` に登録されている一般公開記事について、Qiita API のタグ名とアドベントカレンダー枠（年・カレンダー名の URL 部分・シリーズ・日）を `qiita-browser-metadata.json` に記録します。差分があると `qiita/browser-metadata` ブランチの PR が作成・更新されるので、内容を確認して `main` にマージしてください。

取り込み PR のマージだけでは、記事ファイルは変わらず、公開ワークフローも起動しません。以後、GitHub から公開する際は、同期済みの同じ記事 ID のタグが `public/` に反映されます（Qiita のみの記事も対象）。同期済みのタグを変えるときは Qiita のブラウザから変更し、取り込み PR をマージしてください。Zenn の `topics` は変更しません。

タグ・カレンダー枠を取り込む際、Qiita の本文・タイトルなどがリポジトリの公開用記事と一致していれば、その時点の更新日時を次回公開時の競合チェックに使います。ブラウザで本文なども変更した場合や、取り込み後に Qiita 側でさらに更新があった場合は、従来どおり競合チェックが働きます。アドベントカレンダーの紐付けは記録のみで、公開時に変更しません。
