# Quickstart: Landing Experience (033)

## Run

```powershell
docker compose up -d
cd server; npm run dev                    # registry seed adds the not-yet catalogue at boot
cd landing; npm run dev                   # http://localhost:4321 (Arabic) and /en/
# screenshots (release step):
cd e2e; $env:DEMO_PASSWORD='<strong>'; npx playwright test -c screens/capture.config.ts
cd ../landing; npm run screens:encode
```

## Scenarios

1. Greeting → *Explore my specialty* → *Explore the body*.
2. Hover the heart → label card *Cardiology · Not yet*; hover the head → specialties of the head.
3. Click the head → zoom; click the mouth → dental arch; *Gums* → Periodontics.
4. Choose Dentistry → the arch shrinks, cards assemble (equal to included coverage); *Skip* works; *This is your clinic*.
5. *Explore your workflow* → 7 real screenshots in the page language; a missing image falls back to a drawn screen.
6. Choose Cardiology → *We're not there yet* → *Request my specialty* → the lead appears in the console's Demand.
7. Console: change Cardiology to *planned* → within a minute the site offers *Design partner*.
8. Keyboard only, then reduced motion, then API offline (snapshot, no errors), in Arabic and English.

## Recorded results

| Check | Result |
|---|---|
| Automated suites | *(after the gate)* |
| Lighthouse | *(after the run)* |
| Walk | *(after the walk)* |
