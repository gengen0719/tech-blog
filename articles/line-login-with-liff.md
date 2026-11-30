---
title: "LINEログイン入門｜LIFFでログイン付きのWebアプリを作る"
emoji: "🔑"
type: "tech"
topics: ["line", "liff", "typescript", "認証"]
published: false
---

ログインが必要なアプリを作るなら、普段使っているアカウントで入れるようにする手があります。たとえば、LINEで共有した予定表を開いて、そのまま自分の予定を確認できたら、使い始めるときに新しいパスワードを覚える手間がありません。開発側も、パスワードの登録や再設定を自前で実装せずに済みます。

この記事では、LINEの中でもWebページを開ける **LIFF（LINE Front-end Framework）** を使います。実例は、家族でお手伝いの予定や実績を管理する [お手伝いカレンダー](https://github.com/gengen0719/housework-calendar) です。その実装をもとに、LINEでログインして「自分の情報」を取得するまでをTypeScriptで見ていきます。コード例では画面とAPIを同じオリジンで配信する構成を想定し、画面表示やアプリ固有の処理は省いています。

## まず、2種類のトークンの使い道を押さえる

| トークン | 発行する側 | 使う場面 |
| --- | --- | --- |
| LINEのIDトークン | LINE | アプリのサーバーがログインした人を確認するとき |
| アプリのセッショントークン | アプリのサーバー | 「自分の情報」など、ログインが必要なAPIを呼ぶとき |

画面がLINEからIDトークンを受け取り、アプリのサーバーに送ります。サーバーはLINEに問い合わせて検証し、アプリ用のセッショントークンを返します。ここから先は、画面がセッショントークンを添えて、アプリのAPIを呼びます。

## 1. LIFFでLINEのIDトークンを受け取る

LINE DevelopersコンソールでLINEログインチャネルを作り、LIFFアプリを登録します。エンドポイントには公開した画面のHTTPS URLを設定し、IDトークンを取得するためにスコープの `openid` を有効にします。発行された **LIFF ID** は画面の初期化に使い、**LINEログインチャネルID** はサーバーから検証APIを呼ぶときに使います。[LIFFアプリを登録する](https://developers.line.biz/ja/docs/liff/registering-liff-apps/)

画面側に `@line/liff` を入れ、LIFF URLから開きます。次の例では、Viteの環境変数 `VITE_LIFF_ID` にLIFF IDを入れています。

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

LINEアプリ内では、LIFFの初期化後にIDトークンを取り出します。外部ブラウザで未ログインなら、`liff.login()` で画面が切り替わるので、いったん処理を終えます。ログイン後に戻ってきたページで、この関数をもう一度実行します。

## 2. サーバーでIDトークンを検証する

画面から `POST /v1/sessions` に `{ idToken }` を送ります。サーバーはLINEの検証APIへ、受け取ったトークンと自分のチャネルIDを渡します。検証結果にある `sub` がLINEのユーザーID、`aud` が発行先のチャネルID、`exp` が有効期限です。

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

検証が通ったら、`sub` を手がかりにアプリの利用者を特定し、その利用者IDでセッショントークンを発行します。お手伝いカレンダーでは、この段階で公式アカウントの友だち状態も確認します。本人確認のあとに、そのアプリを利用できる条件を確かめる例です。

たとえばセッショントークンに署名付きJWTを使うなら、発行部分は `jose` で次のように書けます。署名鍵はサーバー側で管理する十分に長いランダムな値を使い、ここでは `Uint8Array` として渡します。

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

`POST /v1/sessions` の処理では、リクエスト本文から文字列の `idToken` を受け取り、検証と利用者の特定が済んだら `{ sessionToken }` をJSONで返します。IDトークンが無効なら `401`、LINEの検証APIに接続できない場合は `503` を返すと、画面で「ログインをやり直す」と「時間をおいて再試行する」を案内し分けられます。

## 3. セッショントークンで「自分の情報」を取得する

画面では、受け取ったセッショントークンを `Authorization` ヘッダーに付けて `GET /v1/me` を呼びます。お手伝いカレンダーでは、このトークンをReactの `useRef` でメモリに保持しています。以下は、取得から最初のAPI呼び出しまでを一つにまとめた例です。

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

`GET /v1/me` のサーバー側では、ヘッダーから取り出したトークンを `readSession()` に渡します。トークンがない場合や、署名・有効期限の検証に失敗した場合は `401` を返します。検証が通ったら、トークンから得たユーザーIDで利用者情報を検索します。画面からユーザーIDを送る必要はありません。

お手伝いカレンダーはここで所属する家族や役割も取得します。「誰がログインしたか」を確かめるのが**認証**で、「その人がどの家族の予定を見たり編集したりできるか」を確かめるのが**認可**です。自分用のメモアプリでも、メモを読み書きする際に、ログイン中のユーザーが所有しているかをサーバーで確認する考え方は同じです。

## 最初は「こんにちは」と表示するところまで

最初の画面では、`GET /v1/me` が返した表示名で「こんにちは、○○さん」と表示するだけで十分です。LINEの中と外部ブラウザの両方で開いてみると、LIFFの初期化からログイン、サーバーでの本人確認までを一通り追えます。そこまでできたら、自分だけのメモや予定表を一つ足すところから始められます。
