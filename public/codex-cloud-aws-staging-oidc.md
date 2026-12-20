---
title: Codex cloudの環境を整備して、個人開発をスマホで完結するようにした
tags:
  - codex
  - AWS
  - OIDC
  - GitHubActions
  - CloudWatch
private: false
updated_at: '2026-12-09T00:21:27+09:00'
id: 38cb074a0a19c61192b9
organization_url_name: works-hi
slide: false
ignorePublish: false
posting_campaign_uuid: null
agreed_posting_campaign_term: false
---

# この記事の内容

Codex Cloudの設定を行い、スマートフォンで個人開発ができる環境を整えたので、その内容を記載します。

作成しているのは、家族のお手伝いの予定や実績を管理する「お手伝いカレンダー」というLINEアプリです。
その開発で実際に設定している内容をもとに記載します。

[お手伝いカレンダーのリポジトリ](https://github.com/gengen0719/housework-calendar)

# Codex Cloudとは

Codex Cloudは、GitHubリポジトリをクラウド上の作業環境に取り込み、コードの編集やテストを実行する仕組みです。

修正の依頼からPRの作成までは、以下の手順で進めます。

1. CodexにGitHubを接続し、対象のリポジトリを選べるようにします。
2. Codex Cloudでリポジトリを選んでタスクを作成し、直したいことと期待する動作を伝えます。たとえば「月を切り替えたときに選択日が前の月に残るので、表示中の月に合わせてください。関連するテストも実行してください」のように依頼します。
3. タスクが終わったら差分とテスト結果を確認します。変更内容に問題がなければ、PRを作成してGitHubでレビューします。

## 環境の設定項目

- **リポジトリへのアクセス**。GitHub連携でCodexにアクセスを許可するリポジトリを選びます。Codexは環境に設定したリポジトリのコードを読み取り、調査や修正に使用します。ブランチへのpushやPRの作成には、操作に応じたGitHub側の権限が必要です。
- **セットアップ**。依存関係のインストールなど、タスク開始前に実行する処理をセットアップスクリプトに記述します。
- **アウトバウンド通信**。エージェントが実行するコマンドのインターネットアクセスを制御します。許可する通信先は、パッケージマネージャー向けのプリセットや個別のドメインで指定します。
- **クラウドサービスへの接続**。AWSなどのサービスに一時認証情報でアクセスする場合は、OIDC接続を設定します。

[Codex Cloudの環境設定](https://learn.chatgpt.com/docs/environments/cloud-environments)

# ステージングへのデプロイを自動化する

LINEアプリの場合、LINEアカウントでログインしたセッションが必要です。
アプリの動作確認はできる限り自動テストでできるように設計していますが、UXの確認などは実際に触ってみる必要があります。
そのため自動デプロイの仕組みを整えました。

PRを `main` にマージすると、GitHub Actionsのデプロイタスクが起動します。
CI が通ると、CDK でデータとアプリのスタックを自動的に反映します。
反映後はデプロイ先でのスモークテストも実施しています。
CloudFront 経由で画面が `200`、セッションなしの API 呼び出しが `401`、Lambda の関数 URL への直接アクセスが `403` になることを確認します。

ここまででも、コードの修正と動作確認までをスマホで行えてるようになり、かなり便利になりました。

[ステージングデプロイの実行記録](https://github.com/gengen0719/housework-calendar/actions/runs/45331643667)

# OIDCで接続してCodex Cloudにログを読ませる

ステージングでエラーなど意図しない動作をしていて、その調査をするときは、スマホからCodexに依頼します。CodexはAWS CLIでCloudWatch Logsを参照します。AWSへの認証にはOIDCを使用します。

:::note info
なお、外部サービスから参照するのはステージング環境の読み取り専用ログに限定しています。ログには個人情報・アクセストークン・セッション情報を出力しない運用とし、検証用データには個人情報の入力もしていません。
:::

## AWSへの接続を設定する

AWS CDK で IAM の OIDC プロバイダーと読み取り専用ロールを定義しました。発行元は `https://auth.openai.com`、Audience は `sts.amazonaws.com` です。ロールの信頼ポリシーでは `aud` と、対象の Codex Cloud 接続を示す `sub` の両方を完全一致で確認します。

Codex Cloud の環境設定で **Advanced → OIDC** から AWS 接続を追加し、CDK が出力する `CodexStagingReadOnlyRoleArn` を設定します。環境を公開して新しいタスクから接続すると、AWS CLI は一時認証情報でアクセスできます。AWS APIを呼び出すには、IAMロールの権限に加えて、Codex Cloudから接続先へのアウトバウンド通信も許可する必要があります。

[Codex Cloud の OIDC 設定](https://learn.chatgpt.com/docs/environments/cloud-environments#access-cloud-resources-with-oidc)

権限はステージングのスタックやロググループに絞っています。DynamoDB はテーブル設定の参照までに留め、SSM パラメータの値や、オリジン認証ヘッダーを含む CloudFront のディストリビューション設定は権限から外しました。

[OIDC ロールの実装 PR](https://github.com/gengen0719/housework-calendar/pull/30)

## AWS APIへのアウトバウンド通信を許可する

環境のインターネットアクセス設定では、パッケージマネージャー向けのプリセットに加え、APIを呼ぶのに必要な東京リージョンの3つのドメインを個別に許可しました。

| 許可ドメイン | 用途 |
| --- | --- |
| `sts.ap-northeast-1.amazonaws.com` | STSで接続中のIAMロールを確認する |
| `cloudformation.ap-northeast-1.amazonaws.com` | ステージングのスタックからロググループ名を調べる |
| `logs.ap-northeast-1.amazonaws.com` | CloudWatch Logsからログイベントを取得する |

環境設定を公開したあと、新しいタスクで読み取り専用ロールを使い、ステージングのAPIのログを取得できることを確認しました。

## Codexにログ調査と修正を依頼する

ステージングで不具合が発生したときは、スマートフォンからCodexに発生時刻や操作の内容を伝えます。たとえば、カレンダーの表示でエラーが発生した場合は、以下のように依頼します。

> ステージングでカレンダーを開いたところ、エラーが発生しました。直近30分のAPIのログをCloudWatch Logsで確認してください。エラーの原因をコードまでたどり、コードに原因があれば修正して関連するテストを実行してください。

Codexは指定された時間帯のログとリポジトリのコードを照合して原因を調べます。修正が必要な場合は、変更内容とテスト結果を確認し、PRにまとめます。PRをマージすると、GitHub Actionsが修正をステージングに反映します。

# まとめ

スマホで行う操作は、Codexへの修正依頼、GitHubでのPRの確認とマージ、必要に応じたログ調査の依頼です。マージ後のデプロイはGitHub Actionsが実行し、ステージングのログはCodex CloudがOIDCで認証して取得します。

これでちょっとした空き時間でも開発を進めることができるようになって幸せです。

おわり。
