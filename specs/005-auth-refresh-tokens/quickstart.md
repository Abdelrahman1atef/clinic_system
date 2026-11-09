# Quickstart — 005 auth-refresh-tokens

```powershell
cd server; npm install            # nodemailer
npm test                          # tests/auth/* need Redis
cd ..\client; npm test
```

## Manual walk-through

1. Sign in. DevTools → Application → Local Storage: `token`, `refresh_token`, `user`. (Amended 2026-11-06, DOC-02: since 026 nothing is stored there; the refresh token is the HttpOnly `clinic_rt` cookie, the access token lives in memory - `client/src/api/client.ts:67-77`.)
2. Set `JWT_EXPIRES_IN=20s` in `server/.env`, restart, sign in, wait 25 s, open *Patients*: the list loads (silent refresh); the stored `token` changed. Restore `15m`.
3. Sign out (sidebar) → Network shows `POST /auth/logout`; replaying the old refresh token with curl → 401.
4. Enter a wrong password 5 times → banner "account is locked … 15 minutes"; the correct password is also refused (423); `docker exec clinic_redis redis-cli DEL "login:fail:<identity id>" "login:lock:<identity id>"` unlocks. (Amended 2026-11-06, DOC-02: the keys are by the identity id, `users.identity_id` of the staff row, since 035 - the old `login:lock:<user id>` unlocks nobody unless the two ids happen to match; `auth.repository.ts:135-150`.)
5. Login → *Forgot password?* → email → banner "If an account exists…". Without SMTP no mail is sent and the server log does NOT print the reset link (amended 2026-11-06, DOC-02: only `mail.not_configured` with the kind and length, `server/src/shared/mailer.ts:96`); point `SMTP_HOST` at a local SMTP sink to read the mail, open the link → set a strong password → redirected to login → sign in with it. The link no longer works a second time.
6. Repeat 4–5 in Arabic.
