---
title: LINEログイン入門｜LIFFでログイン付きのWebアプリを作る
tags:
  - LINE
  - LIFF
  - TypeScript
  - 認証
  - 初心者向け
private: false
updated_at: '2026-11-30T11:23:25+09:00'
id: 21aeaff8ca31f7f302f0
organization_url_name: works-hi
slide: false
ignorePublish: false
posting_campaign_uuid: null
agreed_posting_campaign_term: false
---

# この記事の内容

ログインが必要なアプリを作るとき、そのアプリ内でユーザーやパスワードを管理する方法もありますが、普段使っているアカウントでログインできるようにする方法もあります。

そういった方法を利用すると、ユーザーは新しくパスワードを作る必要がなく、アプリ側でもパスワードの登録や再設定の仕組みを作らずに済みます。

GoogleやXなど様々な仕組みがありますが、この記事では、LIFFを使ってLINEでログインし、ログインしたユーザーの情報をAPIで取得するまでの流れを記載します。

実装例は、家族のお手伝いの予定や実績を管理する「お手伝いカレンダー」というアプリを作ったので、その実装をもとに記載しています。
[お手伝いカレンダーのリポジトリ](https://github.com/gengen0719/housework-calendar)

# LIFFとは

LIFF（LINE Front-end Framework）は、LINEアプリの中でWebアプリを開くことができる仕組みです。
LIFF SDKを使うと、LINEでログインしたユーザーのIDトークンを取得することができます。外部ブラウザから開いた場合も、LINEログインを利用できます。

# ログインからAPIを呼び出すまでの流れ

今回の実装では以下の2種類のトークンを使います。

| トークン | 発行元 | 用途 |
| --- | --- | --- |
| LINEのIDトークン | LINE | ログインしたユーザーを確認する |
| アプリのセッショントークン | アプリのサーバー | ログインが必要なAPIを呼び出す |

まずフロントエンドでIDトークンを取得して、アプリのサーバーに送信します。
サーバーでIDトークンを検証し、ユーザーを確認できたらセッショントークンを発行します。
以降はセッショントークンを付けてAPIを呼び出します。

# LIFFでIDトークンを取得する

LINE DevelopersコンソールでLINEログインチャネルを作成し、LIFFアプリを登録します。
登録時に設定する内容は以下の通りです。

- エンドポイントURLには公開した画面のHTTPS URLを設定
- スコープの `openid` を有効化

登録後に発行されるLIFF IDはフロントエンドで使います。LINEログインチャネルIDは後述のIDトークンの検証で使うので、こちらも控えておきます。

[LIFFアプリを登録する](https://developers.line.biz/ja/docs/liff/registering-liff-apps/)

フロントエンドに `@line/liff` をインストールし、登録したLIFF URLから開きます。
以下の例では、Viteの環境変数 `VITE_LIFF_ID` にLIFF IDを設定しています。

```ts
import liff from "@line/liff";

export async function getLineIdToken(): Promise<string | undefined> {
  await liff.init({ liffId: import.meta.env.VITE_LIFF_ID });

  if (!liff.isInClient() && !liff.isLoggedIn()) {
    liff.login();
    return;
  }

  const idToken = liff.getIDToken();
  if (!idToken) {
    throw new Error("IDトークンを取得できません。openid の設定を確認してください");
  }
  return idToken;
}
```

LINEアプリ内で開いた場合は、初期化が終わると `liff.getIDToken()` でIDトークンを取得できます。
外部ブラウザで開いた場合は、未ログインなら `liff.login()` でLINEのログイン画面に移動します。ログイン後に戻ってきたところで再度この処理が行われます。

# サーバーでIDトークンを検証する

取得したIDトークンを `{ idToken }` の形で `POST /v1/sessions` に送信します。
サーバーからLINEの検証APIに、受け取ったIDトークンとLINEログインチャネルIDを送信します。

検証APIから返ってきた内容のうち、以下の項目を確認します。

- `sub` にLINEのユーザーIDが含まれている
- `aud` が自分のLINEログインチャネルIDと一致する
- `exp` が現在時刻より後になっている

```ts
async function verifyLineIdToken(idToken: string, channelId: string) {
  const response = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    signal: AbortSignal.timeout(5000),
  });

  if (response.status >= 500 || response.status === 429) {
    throw new Error("LINEの検証APIを利用できません");
  }
  if (!response.ok) return null;

  const { sub, aud, exp } = (await response.json()) as {
    sub?: unknown;
    aud?: unknown;
    exp?: unknown;
  };

  if (
    typeof sub !== "string" ||
    sub.length === 0 ||
    aud !== channelId ||
    typeof exp !== "number" ||
    exp <= Math.floor(Date.now() / 1000)
  ) {
    return null;
  }

  return sub;
}
```

検証できたら、`sub` を使ってアプリ内のユーザーを特定します。
お手伝いカレンダーではこのタイミングで、公式アカウントの友だち状態も確認しています。LINEで本人確認をしたあとに、アプリ側で利用条件を確認しているという形です。

## セッショントークンを発行する

ユーザーを特定できたら、アプリ内のユーザーIDを含むセッショントークンを発行します。
今回は署名付きJWTを使う場合の例として、`jose` で発行と検証の処理を書いてみます。署名鍵にはサーバー側で管理する十分に長いランダムな値を使用し、コード例では `Uint8Array` として渡しています。

```ts
import { SignJWT, jwtVerify } from "jose";

export function issueSession(userId: string, signingKey: Uint8Array) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("my-app")
    .setAudience("my-app-api")
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(signingKey);
}

export async function readSession(token: string, signingKey: Uint8Array) {
  const { payload } = await jwtVerify(token, signingKey, {
    algorithms: ["HS256"],
    issuer: "my-app",
    audience: "my-app-api",
    requiredClaims: ["sub", "exp"],
  });

  if (!payload.sub) throw new Error("ユーザーIDがありません");
  return payload.sub;
}
```

`POST /v1/sessions` ではリクエスト本文の `idToken` が文字列であることを確認し、上記の処理で発行したトークンを `{ sessionToken }` の形で返します。
IDトークンが無効な場合は `401`、LINEの検証APIに接続できない場合は `503` を返します。こうしておくと、画面側でログインのやり直しが必要なのか、時間をおいて再試行すればよいのかを区別できます。

# ログインしたユーザーの情報を取得する

セッショントークンを発行できたら、`Authorization` ヘッダーに付けて `GET /v1/me` を呼び出します。
お手伝いカレンダーでは、同じトークンを後続のリクエストでも使えるようにReactの `useRef` で保持しています。
セッションの発行から最初のAPIリクエストまでをまとめると以下のようになります。

```ts
async function loadMe() {
  const idToken = await getLineIdToken();
  if (!idToken) return; // LINEのログイン画面へ移動中

  const session = await fetch("/v1/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!session.ok) throw new Error(`セッションを作れませんでした (${session.status})`);

  const { sessionToken } = (await session.json()) as { sessionToken: string };
  const me = await fetch("/v1/me", {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  if (!me.ok) throw new Error(`ユーザー情報を取得できませんでした (${me.status})`);
  return me.json();
}
```

`GET /v1/me` のサーバー側では、ヘッダーからトークンを取り出して `readSession()` で検証します。
トークンがない場合や、署名や有効期限の検証に失敗した場合は `401` を返します。
検証できた場合は、トークンに含まれるユーザーIDで利用者情報を検索します。このため、フロントエンドからユーザーIDを別途送信する必要はありません。

## ログインしたあとに何ができるか

お手伝いカレンダーでは、ログインしたユーザーがどの家族に所属しているか、どの役割なのかも取得しています。
誰がログインしたかを確認するのが認証で、ログインしたユーザーがどの家族の予定を見たり編集したりできるかを確認するのが認可です。
例えば自分用のメモを編集する機能でも、リクエストを受けたサーバーで、そのメモの所有者がログイン中のユーザーかどうかを確認します。

# まとめ

LINEでログインできるようにして、`GET /v1/me` で取得した表示名を使って「こんにちは、○○さん」と表示するところまで作ると、一通りの流れを確認できます。
LINEアプリ内と外部ブラウザではログイン画面への遷移が違うので、両方から開いてみると動きが分かりやすいです。
自分用のメモや予定表などを作る際に、まずはこのくらいの規模から試してみると良いと思います。
