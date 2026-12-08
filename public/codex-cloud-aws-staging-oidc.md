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

外出先で修正したいことを思いついたとき、スマホから Codex に実装を頼み、その場で PR の差分を確認できると、短い空き時間でも個人開発を進められます。そこで、コードの変更からステージングへの反映、動作確認まで、スマホから一通り進められるように Codex Cloud の環境を整えました。

この記事では、家族のお手伝いの予定や実績を管理する「お手伝いカレンダー」を例に、Codex Cloudで修正を依頼し、ステージングに反映してログを確認するまでの流れを紹介します。

[お手伝いカレンダーのリポジトリ](https://github.com/gengen0719/housework-calendar)

# Codex Cloudとは

Codex Cloudは、リポジトリをクラウド上の作業環境に取り込み、Codexにコードの修正やテストを頼める仕組みです。コマンドはクラウド側で実行されるので、スマホに開発環境を用意せずに作業を依頼できます。

使い始めるときは、以下のように進めます。

1. CodexにGitHubを接続し、対象のリポジトリを選べるようにします。
2. Codex Cloudでリポジトリを選んでタスクを作成し、直したいことと期待する動作を伝えます。たとえば「月を切り替えたときに選択日が前の月に残るので、表示中の月に合わせてください。関連するテストも実行してください」のように依頼します。
3. タスクが終わったら差分とテスト結果を確認します。変更内容に問題がなければ、PRを作成してGitHubでレビューします。

## 環境ごとに設定できること

- **リポジトリへのアクセス**。GitHub連携でCodexにアクセスを許可するリポジトリを選びます。環境に対象のリポジトリを設定すると、Codexはそのコードを読み取って調査や修正を進められます。ブランチへのpushやPRの作成には、操作に応じたGitHub側の権限が必要です。
- **セットアップ**。環境のセットアップスクリプトで、依存関係のインストールなど、タスクを始める前の準備を設定できます。
- **アウトバウンド通信**。エージェントが実行するコマンドのインターネットアクセスを制御できます。通信を許可するときは、パッケージマネージャー向けのプリセットや、個別の許可ドメインを設定できます。
- **クラウドサービスへの接続**。OIDC接続を設定すると、AWSなどのサービスに一時認証情報でアクセスできます。

[Codex Cloudの環境設定](https://learn.chatgpt.com/docs/environments/cloud-environments)

# ステージングへのデプロイを自動化する

PRをマージしたあともスマホで確認を続けられるように、ステージングへの反映をGitHub Actionsに任せています。

`main` に取り込むと GitHub Actions の **Deploy staging** が動きます。`main` の先頭を手動で反映したいときは、**Run workflow** で `main` を選んで実行できます。CI が通ると、Actions が OIDC でデプロイ用ロールを引き受け、フロントエンドをビルドしてから、CDK でデータとアプリのスタックを反映します。

反映後のスモークテストでは、CloudFront 経由で画面が `200`、セッションなしの API 呼び出しが `401`、Lambda の関数 URL への直接アクセスが `403` になることを確認します。OIDC ロールを追加した変更でも、CI、CDK の反映、スモークテストがすべて成功しました。

[ステージングデプロイの実行記録](https://github.com/gengen0719/housework-calendar/actions/runs/45331643667)

# OIDCで接続してCodex Cloudからログを読む

スモークテストは、画面の配信やAPIへのルーティングを確かめるためのものです。ステージングで気になる挙動があったときは、スマホからCodexに調査を頼み、Codex Cloud側でAWS CLIを実行してログを取得できるようにしました。そのために使ったのがOIDCです。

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

たとえば「ステージングのAPIで直近30分に発生したエラーを調べて、発生時刻と件数を教えてください」と依頼します。Codexが調査できることを確かめるため、まず以下のコマンドでログの取得まで試しました。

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

今回の確認では、Codex Cloud から読み取り専用ロールで接続し、API のログイベントを 20 件取得できました。障害調査では、Actions の実行時刻と照らし合わせてログの時間範囲を絞れます。まずワークフローで反映結果を確認し、その後に実行時のログを追う流れです。

# まとめ

スマホからCodexに修正を依頼し、GitHubでPRを確認してマージすると、GitHub Actionsがステージングに反映します。反映後に気になる挙動があれば、同じようにスマホからCodexにログ調査を依頼できます。コードを直すところからステージングでの確認まで、PCを開く時間を待たずに個人開発を進められるようになりました。
