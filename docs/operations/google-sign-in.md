# Google sign-in (hosted web build only)

Owner's decision, 25 Dec 2026: Google sign-in is an **extra** way to sign in, on the **hosted web build only**. The desktop
installation keeps local e-mail and password as its only route, because a clinic has to be able to open with no internet
(`DEPLOYMENT_PROFILE=local`, see `specs/079-hybrid-local-first`). Issue: #754.

## What the code does

| Profile | `GOOGLE_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | What happens |
| --- | --- | --- |
| `local` | anything | `GET /api/v1/auth/google/start` and `/callback` answer `404 errors.not_in_this_profile`. Nothing is sent to Google. |
| `hosted` | empty | Both routes answer `503 errors.google_sign_in_not_configured`; the sign-in screen shows no Google button. |
| `hosted` | all three set | The button appears; the flow below runs. |

The flow: the browser leaves for Google with a single-use `state` and a PKCE S256 challenge; Google returns to
`GOOGLE_REDIRECT_URI` with a code; the server exchanges the code, reads the profile from Google, and signs in the **existing**
clinic user whose e-mail matches a Google-verified address. No account is created from a Google identity. The ordinary session
cookie is set and the browser is sent back to `<CLIENT_URL>/login`. A refusal comes back as `?google_error=<code>`, translated
on the sign-in screen.

A person who belongs to more than one clinic is asked to use the password route (the chooser needs a screen, which a redirect
flow does not have): the answer is `errors.google_sign_in_choose_clinic`.

## What the owner has to create in Google Cloud

Only he can do steps 1-3 and 6: they need his Google account and his consent to what the app is allowed to read. Steps 4-5 are
values he copies to us; we do not need his password at any point.

1. **Create a project.** https://console.cloud.google.com/projectcreate — name it something he will recognise later
   (e.g. `KelanCare clinic`). Note the project ID.
2. **Fill in the OAuth consent screen** (APIs & Services → OAuth consent screen):
   - User type: **External**.
   - App name: `KelanCare` (this is the name the person sees on Google's screen).
   - User support e-mail: his own.
   - App logo: optional, can be added later.
   - Developer contact e-mail: his own.
   - Scopes: add only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. Nothing else.
   - While the app is in **Testing**, add each clinic's Google address under **Test users**; a published app does not need this.
3. **Create the client** (APIs & Services → Credentials → Create credentials → OAuth client ID):
   - Application type: **Web application**.
   - Name: `KelanCare web`.
   - **Authorized redirect URI** — exactly one line, with no trailing slash, and it must be on the **clinic app's own public
     address**, not on the API service's:
     `https://<the clinic app's public address>/api/v1/auth/google/callback`
     Why the app's address and not the API's: the sign-in cookie is host-only and `SameSite=Strict`, and the app calls `/api/*` on
     its own origin, which Vercel rewrites to the API (`client/vercel.json`). A callback answered on the API's own host would set
     the cookie for a host the app never talks to, and the person would land back on the sign-in screen already "signed in".
     Read the address from Vercel: the project whose Root Directory is `client` → **Domains** → the production domain. The same
     string is `CLIENT_URL` on the API service in Render (`render.yaml` leaves it `sync: false`, so it is typed into the
     dashboard, not committed), and the two must be identical.
   - Authorized JavaScript origins: that same app address, with no path.
4. **Copy the Client ID** (ends in `.apps.googleusercontent.com`).
5. **Copy the Client secret** (shown once; it can be reset later if lost).
6. **Decide who may sign in.** Leave the app in *Testing* while he tries it with his own address, then **Publish** it when the
   clinics that should use it are known. Publishing asks Google to review only if the scopes go beyond e-mail and profile, which
   they do not here.

## Where the two values go

On the hosted API's environment (Render → the API service → Environment):

```
GOOGLE_CLIENT_ID=<client id>
GOOGLE_CLIENT_SECRET=<client secret>
GOOGLE_REDIRECT_URI=https://<the clinic app's public address>/api/v1/auth/google/callback
```

`GOOGLE_REDIRECT_URI` is the same string as step 3, on the clinic app's address. The three must match what step 3 registered,
character for character — a mismatch is refused by Google with `redirect_uri_mismatch`
before it ever reaches us. The desktop installer never sets them, and setting them on a local install changes nothing: the profile
refuses the routes regardless.
