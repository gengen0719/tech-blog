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

外出先で修正したいことを思いついたとき、スマホから Codex に実装を頼み、その場で PR の差分を確認できると、短い空き時間でも個人開発を進められます。そこで、コードの変更からステージングへの反映、動作確認まで、スマホから一通り進められるように Codex Cloud の環境を整えました。

家族のお手伝いを管理する「お手伝いカレンダー」で、Codex Cloud の作業中に AWS ステージングの反映状況と Lambda のログを確認できるようにしました。デプロイは GitHub Actions が担当し、Codex Cloud には調査用の読み取り専用ロールを割り当てています。

## Codex Cloud と AWS を OIDC でつなぐ

AWS CDK で IAM の OIDC プロバイダーと読み取り専用ロールを定義しました。発行元は `https://auth.openai.com`、Audience は `sts.amazonaws.com` です。ロールの信頼ポリシーでは `aud` と、対象の Codex Cloud 接続を示す `sub` の両方を完全一致で確認します。

Codex Cloud の環境設定で **Advanced → OIDC** から AWS 接続を追加し、CDK が出力する `CodexStagingReadOnlyRoleArn` を設定します。環境を公開して新しいタスクから接続すると、AWS CLI は一時認証情報でアクセスできます。ネットワークの許可先には、東京リージョンの STS・CloudFormation・CloudWatch Logs のエンドポイントを追加しました。[Codex Cloud の OIDC 設定](https://learn.chatgpt.com/docs/environments/cloud-environments#access-cloud-resources-with-oidc)

権限はステージングのスタックやロググループに絞っています。DynamoDB はテーブル設定の参照までに留め、SSM パラメータの値や、オリジン認証ヘッダーを含む CloudFront のディストリビューション設定は権限から外しました。[OIDC ロールの実装 PR](https://github.com/gengen0719/housework-calendar/pull/30)

## ステージングに反映する

`main` に取り込むと GitHub Actions の **Deploy staging** が動きます。`main` の先頭を手動で反映したいときは、**Run workflow** で `main` を選んで実行できます。CI が通ると、Actions が OIDC でデプロイ用ロールを引き受け、フロントエンドをビルドしてから、CDK でデータとアプリのスタックを反映します。

反映後のスモークテストでは、CloudFront 経由で画面が `200`、セッションなしの API 呼び出しが `401`、Lambda の関数 URL への直接アクセスが `403` になることを確認します。OIDC ロールを追加した変更でも、CI、CDK の反映、スモークテストがすべて成功しました。[ステージングデプロイの実行記録](https://github.com/gengen0719/housework-calendar/actions/runs/45331643667)

## Codex Cloud からログを確認する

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

## スマホで開発を完結するまで

スマホから Codex に修正を頼み、GitHub で PR の差分を確認してマージします。反映結果は GitHub Actions で確認し、気になる挙動があれば Codex にステージングのログ調査を頼めます。OIDC で調査用の権限を渡したことで、手元に AWS CLI を用意することなく、修正から反映後の確認までスマホで進められるようになりました。
