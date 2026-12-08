---
name: qiita-article-workflow
description: Qiita記事はこの手順に沿って作成する
---

# 記載ルール

## 記事ファイルの配置場所と記述形式、organizationの指定について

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

## 記載内容

1. ユーザーの依頼と提供された資料をよく読み、元の意味を理解し、それを保った状態を維持すること
2. 可能な範囲で技術的な内容を確認すること
3. 事実や出典を捏造しないこと

## 文体・トーン
既存の記事の文体やトーンに倣って記述すること

# 記事のレビュー
このリポジトリではmainブランチにマージを行うと記事が公開される構成になっています。
直接mainブランチに修正を加えることは禁止です。
記事を作成したら、mainブランチ向けのPRを作成し、必ずユーザーにレビューを依頼してください
