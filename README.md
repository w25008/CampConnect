# CampConnect

[日本語](#日本語)

CampConnect is a social app for OSFL students. It uses React and Vite for the screens and Supabase for the Postgres database and email sign-in.

Live site: [pulse-sns-nine.vercel.app](https://pulse-sns-nine.vercel.app/). Vercel builds it from the `main` branch on GitHub. The old GitHub Pages site is retired, so install the phone app only from the Vercel URL.

## Features

- Sign up with a confirmed `@osfl.ac.jp` or `@std.it-college.ac.jp` email, sign in, and sign out.
- Reset a forgotten password by email ("Forgot your password?" on the sign-in screen), or change it from your profile after entering the current one. The reset link returns to the page it came from, so that URL must be in Supabase under Authentication > URL Configuration > Redirect URLs.
- Post to the whole school, to selected students, or to a group. Like and comment on posts you can see. Edit and delete your own comments, and add still photos or stickers to them.
- Create groups and manage members. New members can't see earlier posts, and removed members lose access. Group owners can rename the group and set its photo.
- Post on a group board that only members can see. Board posts are not encrypted.
- Find members, follow people, edit your profile (year of study is 1 to 3), and get notifications.
- Add images to school-wide posts, switch between English and Japanese, and pick light or dark mode.
- Send encrypted one-to-one messages after setting up a chat key and saving a recovery code.
- Block a student so they can't send you new messages.
- Report a post or comment as spam, harassment, inappropriate, or other.
- Install the app on a phone. Where supported, the icon shows an unread count.

Things to know:

- Audiences, groups, and encrypted chat need the latest migration and the latest frontend.
- Old plaintext chats are kept and labeled as legacy.
- Reports go to the `reports` table, and nobody is notified. Someone has to check it in Supabase (Table Editor). Sending reports to the school is waiting on a reviewer and an address.
- Student profiles can't be reported yet.
- Images only work on school-wide posts, because the image bucket is public.

## Privacy

- Private messages are end-to-end encrypted: your browser scrambles them before sending, and the server stores only the scrambled text. Staff can't read them. Save your recovery code. If you lose both the browser key and the code, your old messages are gone, and a reset only lets you send new ones.
- Posts and comments are not encrypted. Verified students can see them, and staff can review reported ones.
- Whoever runs the site controls its code, so the chat is a prototype and not as secure as Signal. See [Chat security limits](#chat-security-limits).

## Install on a phone

The app is a PWA, so you install it from the website instead of an app store. An install is tied to the URL it came from, so always use the same one.

- iPhone or iPad: open the site in Safari, tap Share, then Add to Home Screen.
- Android: open the site in Chrome, open the menu, then Install app or Add to Home screen.

The unread badge needs the Badging API. On iOS you must allow notifications for it, and Android support is partial. There are no push notifications. Offline, the service worker shows only the last page you loaded and never caches Supabase data. Icons are in `public/`.

## Database setup

A migration is a numbered SQL file in `supabase/migrations/`. Run them in order in the Supabase SQL editor. A file on your computer does nothing until you run it.

For a new project, run every file in order. For an existing project, run only the missing ones, in order. Don't rerun anything older than `0008`, because some old scripts put back earlier rules.

Notes on recent migrations (each one runs after the one before it):

- `0013_group_roster.sql`: current verified members can see their group's full member list. Outsiders and removed members can't. Run it with the project migration role, then deploy the frontend.
- `0014_edit_post_audience.sql`: lets you change a post's audience when editing. Post and recipients update in one transaction. Deploy the frontend after.
- `0015_image_cleanup.sql`: lets the app delete replaced or removed images. It adds SELECT access (Storage needs SELECT and DELETE to remove a file) only for verified students' own folders in `avatars` and `post-images`. It doesn't delete existing files or find older orphaned images. If cleanup fails, the app shows a warning and keeps the post or photo.
- `0016_saved_posts.sql`: save posts for later. Saved lists are private, and normal visibility rules still apply. Deploy the frontend after.
- `0017_saved_collections.sql`: private collections for saved posts, with a filter on the Saved page. Deploy the frontend after.
- `0019_comment_media_and_editing.sql` (after `0018_username_from_email.sql`): comment editing, photos, and stickers. Photos only work on school-wide posts. Stickers and text work everywhere. No GIFs.
- `0022_security_hardening.sql` (after `0021_leave_and_delete_groups.sql`): posts can only be edited through the app's edit function. Blocking also stops follows, likes, comments, selected-audience posts, and group invites between the two students. Adds chat size limits and rate limits: 20 posts or comments a minute, 40 messages a minute, 10 reports an hour.
- `0024_edit_post_requires_visibility.sql` (after `0023_message_actions.sql`): you can only edit a post you can still see. This stops someone who left a group from widening an old group post to read its comments. No frontend change.
- `0025_post_edit_efficiency_and_limits.sql`: saving without changes no longer marks a post as edited, recipients are only rewritten when they change, selected-audience posts allow up to 200 recipients, and each student can save up to 30 edits a minute. No frontend change.
- `0027_edit_privacy_and_blocks.sql`: moving a group reply to another audience removes the message it quotes, and quotes that already left their group are removed. A post can't move into a group its author joined after writing it. Blocked students can't edit old messages or comments to each other, and each student can edit up to 30 messages a minute. To test it, run `supabase/tests/edit_privacy_and_blocks_test.sql`, which rolls itself back.
- `0030_allow_it_college_email.sql` (after `0029_comment_likes_and_share_to_profile.sql`): also accepts `@std.it-college.ac.jp` emails. Run it before deploying the frontend. To add another school later, change the list in `is_school_email()` and in `src/schoolEmail.js` together.
- `0031_shared_posts_reaction_blocks_usernames.sql` (after both `0030` files): deleting or restricting a post also removes the copies shared to profiles, blocked students cannot react to each other's messages, and IT College usernames end in `_it`. Existing IT College usernames are updated. To test it, run `supabase/tests/shared_posts_reaction_blocks_usernames_test.sql`.

After `0015`, test with two confirmed school accounts:

1. Upload and replace a profile or group photo.
2. Remove a profile photo.
3. Edit and delete an image post.
4. Check that old files leave Storage and current photos stay.
5. Check that the second account can't list or remove files in the first account's folder through the Storage API.

Remove files with the Storage API or the dashboard, never by deleting rows from `storage.objects`.

Supabase auth settings:

1. In Authentication > Sign In / Providers, keep Email and Confirm email on. The school check reads the confirmed address in `auth.users`, so turning confirmation off breaks school-only access. Custom SMTP is already set up. Test delivery to a school inbox before inviting more students.
2. In Authentication > URL Configuration, set the Site URL to the public app URL (currently `https://pulse-sns-nine.vercel.app/`) and add your production and local URLs to Redirect URLs.

Security headers (Content-Security-Policy, clickjacking protection, and others) are in `vercel.json`. Scripts can only load from the app, and the app can only connect to Supabase and the two translation services in `src/lib/translate.js` (Google Translate and MyMemory). If you add an outside script, image host, or API, add its address to `vercel.json` and test with `npm run preview`, which sends the same headers.

## Run locally

You need Node.js 22.12 or newer. In this folder, run:

```bash
npm install
Copy-Item .env.example .env.local
```

(`Copy-Item` is the PowerShell copy command.)

Fill in `.env.local` with the Project URL and publishable key from your Supabase project's Connect dialog:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

Start the app and open the URL Vite prints:

```bash
npm run dev
```

Run `npm run build` before deploying. Never put a Supabase secret or service-role key in a `VITE_` variable or browser code, because anyone can read it. The publishable key is safe in the browser.

## Deploy

1. Apply all migrations through `0031` before deploying the new frontend, since the code depends on them.
2. Push to `main`. Vercel builds and deploys automatically. Check that the deploy finished before inviting students.
3. Test with at least three confirmed school accounts:
   - An unconfirmed or outside email can't read community data.
   - People outside an audience or group can't fetch its posts, comments, likes, or counts, even with direct API calls.
   - New group members can't see old posts, and removed members lose access.
4. Set up chat keys on two accounts and check that:
   - New DMs are stored only as encrypted text.
   - Both people can read them.
   - A third account can't fetch them.
   - A fresh browser can restore chats with the recovery code.
   - A key reset works, and old plaintext chats show as legacy.
   - The app looks right on desktop and on a scrolled mobile screen.

Free plans have usage limits, and Vercel Hobby is for personal, non-commercial use.

## Chat security limits

New messages are encrypted in the browser with ECDH, HKDF, and AES-GCM. Supabase stores the encrypted text, sender and recipient IDs, and timestamps. Each private key has an encrypted backup locked by a random recovery code. The browser keeps the code until sign-out. A second backup, locked by the account password, holds the key and the code, so signing in with the password can restore chats. The server never receives the code or the key unencrypted.

Signing out removes the key and the code from the browser. If the code may not be backed up yet, the app warns first. After an email password reset, the old password backup can't be opened with the new password. A browser that still holds the code fixes this automatically; otherwise the student needs the recovery code.

If a student loses both the key and the code, they can reset and send new messages but can't read their old ones. The other person can still read their copies, because old public keys are kept.

Known gaps:

- No ratchet or forward secrecy, so a leaked key exposes old messages.
- Students don't have to compare keys. The browser remembers the first key it sees for each contact and warns if it changes, but the server could swap in a different key for a first conversation without anyone noticing.
- Whoever controls the site can change its JavaScript, so don't promise that the operator can't read messages.
- Old version-0 messages are plaintext and labeled that way.

References: [Supabase React Auth](https://supabase.com/docs/guides/auth/quickstarts/react), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite).

---

# 日本語

[English](#campconnect)

CampConnectは、学校の学生だけが使えるSNSアプリです。画面はReactとVite、データベース（Postgres）とメール認証はSupabaseで作っています。

公開サイト：[pulse-sns-nine.vercel.app](https://pulse-sns-nine.vercel.app/)。GitHubの`main`ブランチからVercelが自動でビルドします。以前のGitHub Pagesのサイトは使っていません。スマホには、必ずVercelのURLからインストールしてください。

## 主な機能

- `@osfl.ac.jp`または`@std.it-college.ac.jp`のメールアドレスで登録し、確認メールで認証してからログインします。
- パスワードを忘れたときは、ログイン画面の「パスワードをお忘れですか？」から、メールで再設定できます。プロフィールでも、今のパスワードを入力すれば変更できます。再設定のリンクは元のページに戻るため、そのURLをSupabaseの Authentication > URL Configuration > Redirect URLs に登録しておく必要があります。
- 投稿の公開範囲を、全学生、選んだ学生、グループから選べます。見える投稿には、いいねとコメントができます。自分のコメントは編集と削除ができ、写真（静止画）やスタンプも付けられます。
- グループを作り、メンバーを管理できます。新しいメンバーは、参加する前の投稿を見られません。外されたメンバーは、グループを見られなくなります。グループの作成者は、名前と写真を変更できます。
- グループの掲示板は、メンバーだけが見られます。掲示板の投稿は暗号化されません。
- メンバーの検索、フォロー、プロフィールの編集（学年は1〜3年）ができ、通知も届きます。
- 全学生向けの投稿には、画像を付けられます。
- 画面の表示は23の言語から選べます。ライトモードとダークモードも切り替えられます。
- チャットの鍵を設定し、リカバリーコードを保存すると、暗号化された1対1のメッセージを送れます。
- 学生をブロックすると、その人から新しいメッセージが届かなくなります。
- 投稿やコメントを、スパム、嫌がらせ、不適切、その他の理由で通報できます。
- スマホにインストールできます。対応している端末では、アイコンに未読の数が表示されます。

注意点：

- 公開範囲、グループ、暗号化チャットを使うには、最新のマイグレーションと最新のフロントエンドが必要です。
- 暗号化される前の古いチャットは残り、旧形式と表示されます。
- 通報は`reports`テーブルに保存されますが、担当者への通知はありません。Supabaseの Table Editor で確認する必要があります。学校へ通報を送る機能は、確認する担当者と送り先が決まってから対応します。
- 学生のプロフィールは、まだ通報できません。
- 画像の保存場所（バケット）が公開設定のため、画像は全学生向けの投稿だけで使えます。

## プライバシー

- 1対1のメッセージは、エンドツーエンドで暗号化されます。送る前にブラウザで暗号化し、サーバーには暗号文だけを保存するため、運営スタッフは本文を読めません。リカバリーコードは必ず保存してください。ブラウザの鍵とコードの両方をなくすと、古いメッセージは読めなくなります。リセットしても、できるのは新しいメッセージの送信だけです。
- 投稿とコメントは暗号化されません。認証済みの学生が見ることができ、通報された内容はスタッフが確認できます。
- サイトの運営者はコードを変更できます。このチャットは試作品であり、Signalほど安全ではありません。詳しくは[チャットの安全性の限界](#チャットの安全性の限界)を見てください。

## スマホにインストールする

このアプリはPWAです。アプリストアではなく、Webサイトからインストールします。インストールしたアプリは元のURLと結び付くので、いつも同じURLを使ってください。

- iPhone・iPad：Safariでサイトを開き、共有ボタンから「ホーム画面に追加」を選びます。
- Android：Chromeでサイトを開き、メニューから「アプリをインストール」または「ホーム画面に追加」を選びます。

未読の数の表示には、Badging APIが必要です。iOSでは通知の許可も必要で、Androidでは一部の環境だけが対応しています。プッシュ通知は、プロフィールで自分でオンにすると届きます。オフラインでは、最後に開いたページだけが表示されます。Supabaseのデータはキャッシュしません。アイコンは`public/`にあります。

## データベースの準備

マイグレーションは、`supabase/migrations/`にある番号付きのSQLファイルです。SupabaseのSQL Editorで、番号順に実行します。パソコンにファイルを置くだけでは、何も変わりません。

新しいプロジェクトでは、すべてのファイルを順番に実行します。既存のプロジェクトでは、まだ実行していないものだけを順番に実行します。`0008`より前のファイルは、古いルールに戻してしまうものがあるため、再実行しないでください。

最近のマイグレーション（それぞれ、前のファイルのあとに実行します）：

- `0013_group_roster.sql`：認証済みの現在のメンバーが、自分のグループの全メンバーを見られるようにします。メンバー以外の人と、外された人は見られません。プロジェクトのマイグレーション用ロールで実行し、そのあとフロントエンドをデプロイします。
- `0014_edit_post_audience.sql`：投稿の編集時に、公開範囲を変更できるようにします。投稿と宛先は、1つのトランザクションで更新されます。そのあとフロントエンドをデプロイします。
- `0015_image_cleanup.sql`：差し替えた画像や外した画像を、アプリが削除できるようにします。SELECT権限を追加しますが（Storageのファイル削除にはSELECTとDELETEが必要）、対象は`avatars`と`post-images`にある、認証済みの学生本人のフォルダだけです。既存のファイルの削除や、使われていない古い画像の検索はしません。削除に失敗すると警告を表示し、投稿や写真はそのまま残します。
- `0016_saved_posts.sql`：投稿を保存できるようにします。保存リストは本人だけが見られ、通常の公開範囲のルールも適用されます。そのあとフロントエンドをデプロイします。
- `0017_saved_collections.sql`：保存した投稿を、本人だけが見られるコレクションに分けられるようにします。保存済みページで絞り込めます。そのあとフロントエンドをデプロイします。
- `0019_comment_media_and_editing.sql`（`0018_username_from_email.sql`のあと）：コメントの編集、写真、スタンプを追加します。写真は全学生向けの投稿だけで使えます。スタンプと文字はどこでも使えます。GIFは使えません。
- `0022_security_hardening.sql`（`0021_leave_and_delete_groups.sql`のあと）：投稿の編集を、アプリの編集機能からだけに制限します。ブロックすると、二人の間のフォロー、いいね、コメント、選んだ学生への投稿、グループへの招待も止まります。チャットのサイズ制限と回数制限も追加します（投稿・コメントは1分に20件、メッセージは1分に40件、通報は1時間に10件まで）。
- `0024_edit_post_requires_visibility.sql`（`0023_message_actions.sql`のあと）：今も見える投稿だけを編集できるようにします。グループを抜けた人が、昔のグループ投稿の公開範囲を広げてコメントを読むことを防ぎます。フロントエンドの変更はありません。
- `0025_post_edit_efficiency_and_limits.sql`：何も変えずに保存した投稿は「編集済み」になりません。宛先は、変わったときだけ書き直します。選んだ学生への投稿の宛先は200人まで、編集の保存は1人1分に30回までです。フロントエンドの変更はありません。
- `0027_edit_privacy_and_blocks.sql`：グループの返信を別の公開範囲に移すと、引用したメッセージが外れます。すでにグループの外に出ている引用も削除します。投稿した人があとから参加したグループには、その投稿を移せません。ブロック中の学生同士は、相手への古いメッセージやコメントを編集できません。メッセージの編集は1人1分に30件までです。テストするには`supabase/tests/edit_privacy_and_blocks_test.sql`を実行します。変更は自動で元に戻ります。
- `0030_allow_it_college_email.sql`（`0029_comment_likes_and_share_to_profile.sql`のあと）：`@std.it-college.ac.jp`のメールも使えるようにします。フロントエンドをデプロイする前に実行してください。学校を追加するときは、`is_school_email()`と`src/schoolEmail.js`のリストを両方変更します。
- `0031_shared_posts_reaction_blocks_usernames.sql`（2つの`0030`のあと）：投稿を削除したり公開範囲を狭めたりすると、プロフィールにシェアされたコピーも消えます。ブロック中の学生同士は、メッセージにリアクションできません。IT Collegeのユーザー名は最後に`_it`が付き、登録済みのユーザー名も変わります。テストするには`supabase/tests/shared_posts_reaction_blocks_usernames_test.sql`を実行します。

`0015`を実行したら、認証済みの学校アカウント2つで確認します。

1. プロフィール写真とグループ写真をアップロードし、差し替える。
2. プロフィール写真を削除する。
3. 画像付きの投稿を編集し、削除する。
4. 古いファイルがStorageから消え、今の写真が残っていることを確認する。
5. 2つ目のアカウントが、Storage APIを使っても、1つ目のアカウントのフォルダの一覧表示や削除をできないことを確認する。

ファイルの削除には、Storage APIかダッシュボードを使います。`storage.objects`の行を直接削除しないでください。

Supabaseの認証設定：

1. Authentication > Sign In / Providers で、Email と Confirm email をオンのままにします。学校の確認には`auth.users`の認証済みアドレスを使うため、メール確認をオフにすると、学校限定の仕組みが壊れます。カスタムSMTPは設定済みです。学生を招待する前に、学校のメールに届くか確認してください。
2. Authentication > URL Configuration で、Site URL を公開URL（現在は`https://pulse-sns-nine.vercel.app/`）にします。Redirect URLs には、本番とローカルのURLを追加します。

セキュリティヘッダー（Content-Security-Policy、クリックジャッキング対策など）は`vercel.json`にあります。スクリプトはアプリ自身のものだけを読み込めます。接続できるのは、Supabaseと、`src/lib/translate.js`で使う2つの翻訳サービス（Google翻訳とMyMemory）だけです。外部のスクリプト、画像ホスト、APIを追加するときは、`vercel.json`にアドレスを追加し、同じヘッダーを送る`npm run preview`で確認してください。

## ローカルで動かす

Node.js 22.12以上が必要です。このフォルダで実行します。

```bash
npm install
Copy-Item .env.example .env.local
```

（`Copy-Item`は、PowerShellのコピー用コマンドです。）

Supabaseプロジェクトの Connect 画面にある Project URL と publishable key を、`.env.local`に入力します。

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

アプリを起動し、Viteが表示するURLを開きます。

```bash
npm run dev
```

デプロイの前に`npm run build`を実行してください。Supabaseのsecret keyやservice-role keyは、`VITE_`で始まる変数やブラウザのコードに入れないでください。誰でも読めてしまいます。publishable keyは、ブラウザで使っても安全です。

## デプロイ

1. 新しいフロントエンドをデプロイする前に、`supabase/migrations/`のマイグレーションをすべて適用します。
2. `main`にプッシュすると、Vercelが自動でビルドとデプロイをします。学生を招待する前に、デプロイの完了を確認してください。
3. 認証済みの学校アカウントを3つ以上使って確認します。
   - 未認証のメールや学校外のメールでは、コミュニティのデータを読めない。
   - 公開範囲やグループの外の人は、APIを直接使っても、投稿、コメント、いいね、件数を取得できない。
   - グループの新しいメンバーは古い投稿を見られず、外されたメンバーはアクセスできなくなる。
4. 2つのアカウントでチャットの鍵を設定し、次のことを確認します。
   - 新しいDMは、暗号文だけが保存される。
   - 二人とも本文を読める。
   - 3つ目のアカウントは、そのDMを取得できない。
   - 新しいブラウザでも、リカバリーコードでチャットを復元できる。
   - 鍵のリセットができ、暗号化前の古いチャットは旧形式と表示される。
   - パソコンでも、スクロールしたスマホの画面でも、表示が崩れない。

無料プランには使用量の制限があります。VercelのHobbyプランは、個人の非商用利用向けです。

## チャットの安全性の限界

新しいメッセージは、ECDH、HKDF、AES-GCMを使ってブラウザで暗号化します。Supabaseには、暗号文、送信者と受信者のID、日時が保存されます。秘密鍵は、ランダムなリカバリーコードで暗号化してバックアップします。コードは、ログアウトするまでブラウザに残ります。鍵とコードには、アカウントのパスワードで暗号化した2つ目のバックアップもあるため、パスワードでログインするとチャットを復元できます。暗号化されていないコードや鍵が、サーバーに送られることはありません。

ログアウトすると、鍵とコードはブラウザから消えます。コードがまだ保存されていない可能性があるときは、先に警告を表示します。メールでパスワードを再設定すると、古いパスワードで作ったバックアップは、新しいパスワードでは開けません。コードが残っているブラウザがあれば自動で直りますが、なければリカバリーコードが必要です。

鍵とコードの両方をなくした場合、リセットすれば新しいメッセージを送れますが、自分の古いメッセージは読めません。古い公開鍵は残るため、相手は自分の側のメッセージを引き続き読めます。

分かっている課題：

- ラチェットや前方秘匿性がないため、鍵が漏れると古いメッセージも読まれる可能性があります。
- 鍵の照合は必須ではありません。ブラウザは、相手ごとに最初に見た鍵を記憶し、変わると警告します。しかし、最初の会話でサーバーが別の鍵にすり替えても、気づけない可能性があります。
- サイトを管理する人はJavaScriptを変更できます。そのため、「運営者は絶対にメッセージを読めない」とは約束しないでください。
- 古いバージョン0のメッセージは暗号化されておらず、そのことが表示されます。

参考資料：[Supabase React Auth](https://supabase.com/docs/guides/auth/quickstarts/react)、[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)、[Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite)
