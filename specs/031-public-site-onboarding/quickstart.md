# Quickstart: Public Site and Self-Service Onboarding (031)

Contracts: [public API](contracts/public-api.md), [clinic API](contracts/clinic-api.md), [site](contracts/landing.md).

## Run

```powershell
docker compose up -d
cd server;  npm run prisma:deploy; npm run db:roles; npm run seed; npm run dev        # API :5000 (SMTP unset → e-mails in the log/outbox)
cd client;  npm run dev                                                               # app :5173 (/signup, /invite)
cd admin;   npm run dev                                                               # console :5174 (leads, funnel)
cd landing; npm run dev                                                               # site :4321 (snapshot from :5000)
```

## Automated checks (local CI gate)

```powershell
cd landing; npm test; npm run lint; npm run build        # build runs the snapshot and the claims guardrail
cd server;  per-folder Jest (tests/public, tests/signup, tests/invitations, tests/onboarding + the full run), lint, typecheck, migration safety + drift
cd client;  npm test; npm run lint; npm run build:check
cd admin;   npm test; npm run build
```

## Scenarios

1. **Journey (US1)** — `/` (Arabic) and `/en/`: greeting, *Skip intro*, explore by body → Mouth & teeth → Periodontics
   (available) → tour → CTAs; Orthodontics (partial) shows included / not yet; Dermatology (requested) shows the request
   screen; the address carries `?s=`; JavaScript off still lists every specialty.
2. **Requests (US2)** — submit a specialty request and a demo request → console Leads shows both with consents (text
   version) and attribution; repeat → "already on the list"; 21 quick posts → 429.
3. **Classic page (US3)** — pricing equals the console's public plans; legal pages show the notice; Lighthouse mobile on
   `/` and `/en/` (performance, accessibility, SEO ≥ 90).
4. **Sign-up (US4)** — *Start free trial* → form → "check your e-mail" → open the link from the outbox/log → factor
   set-up for the new Owner → dashboard of a trialing clinic with Dentistry, a main branch, services and templates; the
   lead (source trial) is linked in the console.
5. **Checklist (US5)** — the dashboard card lists the nine items; follow each link; book the first appointment; time
   from sign-up recorded (target ≤ 15 minutes).
6. **Invitations (US6)** — Users → *Invite* → the person shows *Invited* → open the link → set a password → signed in;
   the old link after *Send again* is refused.
7. **Funnel (US7)** — click through the site; console Funnel shows the visitor steps for today.

## Recorded results

| Check | Result |
|---|---|
| Automated suites | *(after the gate)* |
| Lighthouse (mobile) | *(after the gate)* |
| Sign-up → first appointment (agent timing) | *(after the walk)* |
