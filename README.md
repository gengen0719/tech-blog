# tech-blog

Qiita の記事は `public/`、Zenn の記事は `articles/` に置きます。

## Qiita への自動投稿

1. [Qiita のアプリケーション設定](https://qiita.com/settings/applications)で、`read_qiita` と `write_qiita` を付けた個人用アクセストークンを発行します。
2. GitHub の **Settings → Secrets and variables → Actions** で、リポジトリの Secret `QIITA_TOKEN` に登録します。
3. 作業ブランチで `npm ci` を実行し、`npx qiita new <ファイル名>` で記事を作成します。`npx qiita preview` で確認し、公開できる状態になったら PR を `main` にマージします。

`public/`、`qiita.config.json`、公開ワークフローの変更が `main` に入ると、GitHub Actions の **Publish articles** が Qiita CLI で投稿・更新します。下書きを Qiita の公開対象から外すには `ignorePublish: true` を設定してください。`private: true` は Qiita の限定共有として投稿する設定です。

公開後、記事 ID や更新日時の差分は GitHub Actions が `main` にコミットします。ブランチ保護を有効にする場合は、ワークフローの `GITHUB_TOKEN` がこのコミットをプッシュできる設定にしてください。

失敗時は **Actions → Publish articles** でエラーを確認してください。Qiita 側で投稿済みの記事があれば、記事 ID をリポジトリに反映してから `main` を選択して **Run workflow** で再実行します。
