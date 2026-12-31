# TgTube setup

## 1. Keys
- Telegram: message @BotFather, send /newbot, copy the token.
- YouTube: in console.cloud.google.com create a project, enable "YouTube Data API v3", create an API key.

## 2. Host
Needs Node 20.6+ and a public HTTPS address. Use a VPS or a Node host, or for testing:
`cloudflared tunnel --url http://localhost:3000`

## 3. Run
    cp .env.example .env    # fill it in
    npm install
    npm start
Send /start to your bot.
On hosts that set environment variables in a dashboard, start with `node server.js`.

## 4. Google sign-in
- Configure the OAuth consent screen and add your email as a test user.
- Add scope `youtube.readonly`.
- Create an OAuth client of type "Web application".
- Redirect URI: PUBLIC_URL + `/auth/google/callback`
- Put the client ID and secret in .env and restart.

## Limits
- Autoplay plays the next video in the list you opened. The first video may need one tap on Android.
- Playback stops or pauses when Telegram is in the background.
- Search uses much more API quota than the home feed.
- While the consent screen is in Testing, Google sign-in expires after 7 days. Public release needs Google verification.
- tokens.json holds users' Google tokens in plain text. Keep it private; use an encrypted database before going public.
- The host must keep files, or users must sign in again after a restart.
