---
name: qiita-article-workflow
description: このリポジトリでQiita CLIを使って記事を作成・編集・プレビュー・公開する。記事の下書き、レビュー準備、公開を依頼されたときに使用する。
---

# Qiita記事の作成・公開

このリポジトリでQiita記事を扱うときは、以下の手順に従ってください。

## リポジトリのルール

- Qiita CLIの記事ファイルは `public/` 直下に置きます。
- `articles/` は別用途のコンテンツ置き場です。Qiita記事の下書きは置かないでください。
- フロントマターはQiita CLI形式を使います。`emoji`、`type`、`topics`、`published` などZenn形式のフィールドは使わないでください。
- ユーザーから別の指定がない限り、`organization_url_name: works-hi` にします。
- 新しい記事では `id: null`、`private: false` とし、以下のQiita CLI用フィールドを使います。`private: false` にしただけでは記事は公開されません。

```yaml
---
title: "記事タイトル"
tags:
  - トピック1
  - トピック2
private: false
updated_at: ''
id: null
organization_url_name: works-hi
slide: false
ignorePublish: false
posting_campaign_uuid: null
agreed_posting_campaign_term: false
---
```

記事ファイルは `public/` 直下に作成します。ファイル名の指定があればそれを使い、なければ内容が分かる重複しない名前にします。既存ファイルを上書きする前に、必ず内容を確認してください。

## 下書きとレビュー

1. ユーザーの依頼と提供された資料を読みます。元の意味を保ち、可能な範囲で技術的な内容を確認し、事実や出典を捏造しないでください。
2. 指定されたMarkdownファイルを `public/` に作成または編集します。Qiita形式のフロントマターを維持し、上記のorganizationを設定します。
3. フロントマター、タグ、Markdownの構成、リンク、コード例を確認します。準備中の記事は公開しないでください。
4. 次のコマンドでプレビューします。

   ```sh
   npx qiita preview
   ```

5. プレビューを確認できる状態になったことと、見つかった問題をユーザーに伝えます。公開前にユーザー自身がレビューできるようにしてください。

## 承認後にのみ公開

公開すると記事が一般に公開されます。この会話でユーザーが明示的に承認するまでは、公開コマンドを実行したり、公開を目的として変更を `main` にpushしたりしないでください。

承認後、次のコマンドで指定された記事を公開します。

```sh
npx qiita publish <ファイル名>
```

Qiita CLIの認証が済んでいない場合は、ユーザー自身が `npx qiita login` で認証する必要があることを説明してください。トークンを尋ねたり、表示したりしないでください。公開時のエラーは明確に伝え、コマンドで成功が確認できない限り公開済みと報告しないでください。

GitHub Actionsのワークフローも、`main` へのpushまたは手動実行で記事を公開します。`main` に反映される変更も公開操作として扱ってください。承認されていない同じ下書きに対して、ローカル公開とワークフロー公開の両方を行わないでください。
