# Quickstart — 005 auth-refresh-tokens

```powershell
cd server; npm install            # nodemailer
npm test                          # tests/auth/* need Redis
cd ..\client; npm test
```

## Manual walk-through

1. Sign in. DevTools → Application → Local Storage: `token`, `refresh_token`, `user`.
2. Set `JWT_EXPIRES_IN=20s` in `server/.env`, restart, sign in, wait 25 s, open *Patients*: the list loads (silent refresh); the stored `token` changed. Restore `15m`.
3. Sign out (sidebar) → Network shows `POST /auth/logout`; replaying the old refresh token with curl → 401.
4. Enter a wrong password 5 times → banner "account is locked … 15 minutes"; the correct password is also refused (423); `docker exec clinic_redis redis-cli DEL "login:lock:<user id>"` unlocks.
5. Login → *Forgot password?* → email → banner "If an account exists…". Without SMTP the server log prints the reset link at `warn`; open it → set a strong password → redirected to login → sign in with it. The link no longer works a second time.
6. Repeat 4–5 in Arabic.
