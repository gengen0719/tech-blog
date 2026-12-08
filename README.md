# tech-blog

Qiita の記事は `public/`、Zenn の記事は `articles/` に置きます。

## Qiita への自動投稿

1. [Qiita のアプリケーション設定](https://qiita.com/settings/applications)で、`read_qiita` と `write_qiita` を付けた個人用アクセストークンを発行します。
2. GitHub の **Settings → Secrets and variables → Actions** で、リポジトリの Secret `QIITA_TOKEN` に登録します。
3. 作業ブランチで `npm ci` を実行し、`npx qiita new <ファイル名>` で記事を作成します。`npx qiita preview` で確認し、公開できる状態になったら PR を `main` にマージします。

`public/` や `qiita.config.json` の変更が `main` に入ると、GitHub Actions の **Publish articles** が Qiita CLI で投稿・更新します。下書きを Qiita の公開対象から外すには `ignorePublish: true` を設定してください。`private: true` は Qiita の限定共有として投稿する設定です。

公開後、記事 ID や更新日時の差分は `qiita/publish-metadata` ブランチに push されます。作成された PR の差分を確認して `main` にマージしてください。書き戻しが済むと次の公開を実行できます。

PR の自動作成には、GitHub の **Settings → Actions → General → Workflow permissions** で **Allow GitHub Actions to create and approve pull requests** が有効である必要があります。組織の設定などで有効にできない場合は、push 済みの `qiita/publish-metadata` ブランチから手動で `main` 向けの PR を作成してください。

### 公開後に書き戻しが失敗した場合

Actions のログに `Posted` がある場合は、その記事 ID を控えます。**Actions → Publish articles → Run workflow** で `main` と `sync` モードを選び、`recover_article` に `ファイル名（拡張子なし）=Qiitaの記事ID` を指定します。`sync` はQiitaから記事を取得し、差分を確認するためのPRを作成します。このモードではQiitaへの投稿は実行されません。
