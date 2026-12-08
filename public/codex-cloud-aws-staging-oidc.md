---
title: Codex cloudの環境を整備して、個人開発をスマホで完結するようにした
tags:
  - Codex
  - AWS
  - OIDC
  - GitHubActions
  - CloudWatch
private: false
updated_at: ''
id: null
organization_url_name: works-hi
slide: false
ignorePublish: false
posting_campaign_uuid: null
agreed_posting_campaign_term: false
---

# この記事の内容

お手伝いの予定や実績を管理する「お手伝いカレンダー」では、スマホからCodexに修正を依頼し、GitHubでPRを確認します。この記事では、Codex Cloudの設定と、ステージングへのデプロイ、反映後のログ確認の流れを説明します。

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

PRを `main` にマージすると、GitHub Actionsの **Deploy staging** が起動します。`main` の先頭を手動で反映したいときは、**Run workflow** で `main` を選んで実行できます。CI が通ると、Actions が OIDC でデプロイ用ロールを引き受け、フロントエンドをビルドしてから、CDK でデータとアプリのスタックを反映します。

反映後のスモークテストでは、CloudFront 経由で画面が `200`、セッションなしの API 呼び出しが `401`、Lambda の関数 URL への直接アクセスが `403` になることを確認します。OIDCロールを追加した際のワークフローでは、CI、CDKによるデプロイ、スモークテストが完了しています。

[ステージングデプロイの実行記録](https://github.com/gengen0719/housework-calendar/actions/runs/45331643667)

# OIDCで接続してCodex Cloudからログを読む

ステージングの動作を調査するときは、スマホからCodexに依頼します。CodexはAWS CLIでCloudWatch Logsを参照します。AWSへの認証にはOIDCを使用します。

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

環境設定を公開し、新しいタスクで以下のAWS CLIコマンドを実行して接続を確認します。

## CloudWatch Logsを確認する

たとえば「ステージングのAPIで直近30分に発生したエラーを調べて、発生時刻と件数を教えてください」と依頼します。接続とログ取得の確認には、以下のコマンドを使用します。

まず STS で引き受けたロール名を確認します。次に CloudFormation から API Lambda のロググループの物理名を取得します。スタックから名前を引けるので、CloudWatch Logs のロググループをアカウント全体で列挙する権限は不要です。

```bash
set -e
export AWS_PROFILE=AWS
export AWS_DEFAULT_REGION=ap-northeast-1

aws sts get-caller-identity --query Arn --output text

log_group=$(aws cloudformation list-stack-resources \
  --stack-name Housework-staging-App \
  --query "StackResourceSummaries[?starts_with(LogicalResourceId, 'ApiLogGroup') && ResourceType=='AWS::Logs::LogGroup'].PhysicalResourceId | [0]" \
  --output text)
test -n "$log_group" && test "$log_group" != None || exit 1

# 直近24時間の最初のページを最大20件読み、本文を出さずに件数を表示
aws logs filter-log-events \
  --log-group-name "$log_group" \
  --start-time "$(( ($(date +%s) - 86400) * 1000 ))" \
  --limit 20 --no-paginate --query 'length(events)' --output text
```

接続確認では、読み取り専用ロールでAPIのログイベントを20件取得しました。デプロイ後の障害を調査する際は、GitHub Actionsで反映結果を確認し、実行時刻を基にログの検索範囲を絞ります。

# まとめ

スマホで行う操作は、Codexへの修正依頼、GitHubでのPRの確認とマージ、必要に応じたログ調査の依頼です。マージ後のデプロイはGitHub Actionsが実行し、ステージングのログはCodex CloudがOIDCで認証して取得します。
