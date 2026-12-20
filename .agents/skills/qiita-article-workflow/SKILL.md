---
name: qiita-article-workflow
description: Qiita記事はこの手順に沿って作成する
---

# 記載ルール

## 記事ファイルの配置場所と記述形式、organizationの指定について

- **Qiita と Zenn の同時公開（デフォルト）**: 新規記事は `articles/<slug>.md` に Zenn 形式で作成します。`main` にマージすると、Zenn は GitHub 連携で自動公開され、GitHub Actions（`Publish articles`）が `public/<slug>.md` へ変換して Qiita にも同時公開します。
  - `<slug>` は 12〜50 文字の半角英小文字・数字・ハイフン・アンダースコア（`[a-z0-9_-]`）にします。
  - デフォルトの Qiita Organization は `crosspost.config.json` の `defaultOrganization`（`works-hi`）が適用されます。Qiita 側のタグ表記を分けたい場合は `qiita_tags`、Zenn のみにしたい場合は `qiita: false` をフロントマターに指定できます。
  - 公開時は `published: true`、下書きのままにする場合は `published: false` にします。

```yaml
---
title: "記事タイトル"
emoji: "📝"
type: "tech"
topics: ["aws", "githubactions"]
published: true
---
```

- **Qiita のみの記事を作成・更新する場合**: ユーザーから Qiita のみと明示された場合や既存の `public/*.md` を更新する場合は、`public/` 直下に Qiita CLI 形式で配置します。ユーザーから別の指定がない限り、`organization_url_name: works-hi` とし、新規記事では `id: null`、`private: false`、`ignorePublish: false` を設定します。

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

既存ファイルを上書きする前に、必ず内容を確認してください。記事作成後は `npm run validate` で形式チェックを行います。

## 記載内容

1. ユーザーの依頼と提供された資料をよく読み、元の意味を理解し、それを保った状態を維持すること
2. 可能な範囲で技術的な内容を確認すること
3. 事実や出典を捏造しないこと

## 構成と具体例

- 導入で、何を整備・実装したか、題材にしたプロジェクトは何か、記事で扱う範囲はどこまでかを短く示す。
- 初出のツールは、概要と基本操作を説明してから、今回の構成や応用手順につなげる。設定を説明する場合は、実際に使った設定値や権限、通信先などを用途とあわせて示す。
- 利用の流れを説明する節では、読者が何を入力・依頼し、どのような結果を確認するかを具体例で示す。コマンドは、読者が設定や検証手順を再現するために必要な場合に掲載する。

## 文体・トーン

- 既存の記事の文体に倣い、構成、手順、確認結果を淡々と記述する。
- 初めて試したことや機能への驚きを語り口の軸にせず、何を設定し、どう使うかを具体的に書く。
- 指定された文面はそのまま反映し、確認した事実と説明用の例が読み手に区別できるようにする。

# 記事のレビュー
このリポジトリではmainブランチにマージを行うと記事が公開される構成になっています。
直接mainブランチに修正を加えることは禁止です。
記事を作成したら、mainブランチ向けのPRを作成し、必ずユーザーにレビューを依頼してください
