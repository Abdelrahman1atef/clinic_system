# Clinic Platform — Business Model

Nov 3, 2026 · @Masader

## Executive summary

The platform is a bilingual cloud system for private clinics, sold as a monthly or annual subscription, starting with Saudi dental clinics that must meet ZATCA Phase 2 by 1 February 2027. The base case reaches 400 Saudi and Gulf clinics and 300 Egyptian clinics, and SAR 2.9 million of yearly recurring revenue, by the end of 2029.

| Question | Answer |
| --- | --- |
| What it is | One Arabic-first system for reception, clinical work (dental chart, perio, prescriptions), billing with insurance and VAT, ZATCA e-invoicing and WhatsApp reminders; 61 features merged |
| Who pays | The clinic owner: first small and multi-doctor dental clinics in Saudi Arabia, then dental groups, dermatology, the Gulf and Egypt |
| How it makes money | Subscriptions by clinic size (Saudi proposal SAR 299 / 649 / 1,399 a month; Egypt EGP 699–2,499), plus message usage, add-ons and onboarding services |
| Why clinics switch | Arabic-first, real dental depth, Gulf and Egyptian money rules, and ZATCA compliance in every plan |
| Unit economics | Saudi clinic: about SAR 550 a month, 77% margin, acquisition cost repaid in under 4 months; Egypt: 44% margin, needs volume |
| Path | Pilot in December 2026, Saudi launch in January 2027, 40 Saudi clinics by end-2027, Egypt from mid-2027, the Gulf in 2028 |
| What blocks revenue | Prices (D4), payment gateway (D7), hosting region with counsel, and the legal pack: owner decisions, not engineering |

All prices, counts and costs below are proposals and assumptions for the owner to confirm; sources are listed at the end.

## The problem and the product

Small and mid-size clinics in Saudi Arabia and Egypt still run on paper files, WhatsApp chats and spreadsheets, or on desktop software with no Arabic-first workflow, no insurance logic and no e-invoicing. The platform replaces all of that with one bilingual (Arabic/English) cloud system covering the front desk, the doctor, the money and the patient messages.

**What clinics struggle with today**

- **Front desk:** double bookings, no-shows, walk-ins mixed with appointments, cash collected without a trail.
- **Doctor:** findings, charts and prescriptions written by hand; no history at the chair; follow-ups forgotten.
- **Money:** insurance shares worked out by hand, unpaid balances lost, VAT and ZATCA e-invoicing deadlines approaching.
- **Owner:** no daily view of revenue per doctor, no control over discounts, no record of who changed what.
- **Patients:** no reminders, no digital prescription, long waits with no queue screen.

**What the platform already does (features 001–061 merged, 062–064 in progress)**

| Area | Built today |
| --- | --- |
| Reception | Appointments, waitlist, walk-ins, check-in with payment before the waiting room, hall queue screen, bulk reschedule |
| Patient file | Registration with ID types, medical alerts, allergies, pregnancy, documents and X-rays, timeline |
| Clinical | Visit workflow, diagnoses from an ICD-10 catalogue, odontogram (two chart styles), treatment plans with sessions and fixed-price agreements, periodontal charting and research analytics, intake vitals, follow-up policy |
| Prescriptions | Drug catalogue, safety warnings (allergies, interactions, child dosing), sets, QR-verified print, send by WhatsApp |
| Billing | Services and price lists, invoices, payments, refunds, credit notes, insurance companies and coverage, VAT with citizen exemption, three-decimal currencies, collections per receptionist, provider income |
| E-invoicing | ZATCA Phase 1 and 2 for the platform's own invoices (built); for clinics' invoices in final testing (feature 063) |
| Communication | WhatsApp, SMS and e-mail; reminders, confirmations, payment reminders, campaigns with marketing consent and STOP handling |
| Insight | Revenue, outstanding, appointments, no-shows and patient reports; CSV export; printable business report |
| Specialties | Dental (full); dermatology (beta: lesion map, photos with consent, biopsies); a registry for more |
| Platform (SaaS) | Self-service sign-up with trial, plans and module entitlements, usage limits, subscription billing, operator console, support sessions with owner approval, tenant export and deletion, custom domains |
| Trust | Row-level tenant isolation in the database, full audit log, two-factor sign-in, encrypted off-site backups, observability and alerting, runs on any Docker host |

The product is pre-revenue. A pilot with one VAT-registered Saudi dental clinic is being prepared. The production-readiness audit of 25 October 2026 still reads NO-GO for the pilot and for public launch; its engineering items are being closed one by one, and the owner checklist (legal pack, hosting region, gateway, prices) remains.

## Customer segments and markets

The first customer is a private dental clinic with one to five dentists in Saudi Arabia that must issue ZATCA Phase 2 invoices by 1 February 2027. Dermatology and multi-branch clinics follow; hospitals are out of scope.

**Segments, in the order to win them**

| # | Segment | Size of clinic | What they buy | Fit today |
| --- | --- | --- | --- | --- |
| 1 | Solo or small dental clinic | 1 branch, 1–2 dentists, 2–5 staff | Booking, chart, billing, reminders, e-invoicing | Full |
| 2 | Multi-doctor dental clinic | 1 branch, 3–6 dentists, insurance patients | Plus insurance, perio, reports per doctor, collections | Full |
| 3 | Dental group | 2–5 branches | Plus branch access, cross-branch patient file, custom domain | Full |
| 4 | Dental and dermatology clinic | 1 branch, 2 specialties | Plus skin map, photos with consent, biopsies | Beta |
| 5 | Polyclinic (other specialties) | Several departments | Needs specialty modules not yet built (14 specialties requested on the public site) | Later |

**Markets** (the system already accepts sign-ups from these eight countries, Arabic by default)

| Market | Currency, VAT | Order (D24) | Why | What must be true before selling |
| --- | --- | --- | --- | --- |
| Saudi Arabia | SAR, 15% | First | Highest price point, ZATCA Wave 25 deadline, the pilot clinic, hosting in the Kingdom planned | Legal pack, payment gateway, production ZATCA onboarding, real prices |
| UAE, Kuwait, Qatar, Bahrain, Oman | AED 5%, KWD 0%, QAR 0%, BHD 10%, OMR 5% | Second | Similar clinics and prices; three-decimal currencies already supported | Separate hosting per data rules (UAE pilot stack about $80 a month); local messaging senders |
| Egypt | EGP, 14% | Third (packages ready) | Large number of clinics, strong WhatsApp habit, four launch packages already priced | Hosting in Egypt or a transfer permit under Law 151/2020; processor licence; low-cost support |
| Jordan | JOD, 16% | Third | Similar to Egypt, higher price point | Market and tax review |

**How big the prize is.** No official 2025 count of private dental clinics was found for either country; the Ministry of Health's 3,253 dental clinics are its own facilities only ([source](https://www.moh.gov.sa/en/ministry/mediacenter/news/pages/news-2023-07-24-001.aspx)). The plan therefore sizes from the bottom up: 350 Saudi clinics at about SAR 500 a month, the year-3 target below, is SAR 2.1 million of yearly recurring revenue. Pulling the private-clinic counts from the MOH statistical yearbook and Egypt's CAPMAS health bulletin is an open item.

## Value proposition

The promise to a clinic owner: run the whole clinic in Arabic on one screen, collect every riyal or pound you earn, and be ready for ZATCA and the insurers, without an IT team.

| Who | Pain today | What they get | Proof point in the product |
| --- | --- | --- | --- |
| Owner | No daily numbers, leakage at the desk, compliance deadlines | Revenue by doctor and service, collections per receptionist, discount caps, full audit trail, ZATCA-ready invoices | Reports dashboard, My collections slip, `max_discount_pct`, audit log, e-invoicing |
| Doctor | Paper charts, slow prescriptions, lost follow-ups | Guided visit, one-click diagnoses, odontogram and perio chart, prescription in under a minute, own income view | Visit steps, ICD-10 catalogue, prescription sets, My income |
| Receptionist | Phone and WhatsApp chaos, cash disputes | Today board, walk-in check-in with payment, queue screen, reminders sent automatically, own cash slip | Today board, hall display, automations, collections |
| Accountant | Spreadsheets, insurer receivables unclear | Invoices, credit notes, insurer allocations, cash summary, CSV export | Billing module, receivables, reports CSV |
| Patient | Waiting, forgetting, paper prescriptions | WhatsApp reminders and confirmations, digital prescription with a verify code, faster check-in | Communication center, prescription send, QR verify |

**Why switch from what they use now**

1. **Arabic first, not translated:** every screen, print and message is native Arabic with an English twin.
2. **Built for Gulf and Egyptian money rules:** VAT with the Saudi-citizen exemption, insurance co-pay, three-decimal currencies (KWD, BHD, OMR, JOD), ZATCA Phase 2.
3. **Specialty depth:** a real dental chart and perio module, with dermatology next, instead of a generic booking tool.
4. **Fast to start:** self-service sign-up, a setup checklist and a demo clinic; patient import from Excel.
5. **Safe by design:** each clinic's data is isolated in the database itself, every change is audited, backups are encrypted and kept in the region.

## Packaging: plans, modules and limits

Sell four plans that differ by clinic size and depth, with compliance in every plan. The system already enforces this: 23 modules switch on per plan, and limits on users, doctors, branches, storage and monthly messages are checked on every write.

**What exists in the product today.** Four seeded plans (Starter, Clinic, Multi-branch, Enterprise) with placeholder prices of SAR 249, 549 and 1,199 and custom (decision D4 open). All are hidden from the public until the owner publishes real prices. Trials last 14 days on Clinic-level features with no card, then 7 days read-only.

**Proposed plans (same four codes, limits adjusted to how clinics buy: by doctors)**

|  | Starter | Clinic | Multi-branch | Enterprise |
| --- | --- | --- | --- | --- |
| For | Solo or small dental clinic | Multi-doctor clinic with insurance | Dental group | Large groups, custom needs |
| Branches | 1 | 1 | Up to 3 | Custom |
| Doctors | 2 | 5 | 12 | Custom |
| Users in total (doctors included) | 5 | 12 | 30 | Custom |
| WhatsApp and SMS messages a month | 500 | 2,000 | 6,000 | Custom |
| Storage (X-rays, documents) | 5 GB | 20 GB | 60 GB | Custom |
| Patients, appointments, visits, odontogram, prescriptions, documents | Yes | Yes | Yes | Yes |
| Billing, VAT, ZATCA e-invoicing (Saudi) | Yes | Yes | Yes | Yes |
| Reminders and confirmations | Basic set | All automations | All automations | All automations |
| Insurance companies, co-pay, receivables | — | Yes | Yes | Yes |
| Periodontal chart, campaigns and segments, clinical export | — | Yes | Yes | Yes |
| Several branches, perio research analytics | — | — | Yes | Yes |
| Own web address (custom domain), priority support | — | — | — | Yes |

**Add-ons**

- Extra doctor, extra branch, extra 1,000 messages, extra storage.
- Dermatology module: free while in beta, then a paid specialty pack; each new specialty becomes a pack the same way.
- Priority support and onboarding services (data migration, staff training).
- Later: NPHIES insurance claims, Egyptian e-receipts, lab and radiology modules.

**Packaging rules**

1. Compliance is never an upsell: VAT, ZATCA and the audit log are in every plan.
2. A clinic that downgrades keeps reading its records; only new actions in the lost module are refused (built).
3. The owner-dentist is one account; the shared accountant login counts inside the user limit.
4. Marketing campaigns use paid marketing messages, so they draw on the message allowance at a higher rate or are billed as usage.

## Pricing and revenue streams

Recommended Saudi prices are SAR 299, 649 and 1,399 a month before VAT, with annual prepay at 10 months; Egypt uses the four packages already drafted (EGP 699 to 2,499). Subscriptions are about 90% of revenue; usage, add-ons and services make up the rest.

**Saudi Arabia (SAR, before 15% VAT) — proposal for decision D4**

| Plan | Monthly | Annual (10 months) | Placeholder in the system today |
| --- | --- | --- | --- |
| Starter | 299 | 2,990 | 249 |
| Clinic | 649 | 6,490 | 549 |
| Multi-branch | 1,399 | 13,990 | 1,199 |
| Enterprise | From 2,500, quoted | Quoted | Custom |

Why these numbers: a 2-dentist clinic pays SAR 299, about the fee of two patient visits a month; Clinic covers insurance and perio, which multi-doctor clinics need; the steps keep the price per doctor between SAR 115 and 150. A founder price (Starter 249, Clinic 549) locked for 12 months rewards the launch cohort.

**Gulf:** the Saudi price converted to the local currency and rounded, with local VAT.

**Egypt (EGP, before 14% VAT) — the packages drafted on 2 November 2026**

| Package | Limits | Monthly | Annual (10 months) |
| --- | --- | --- | --- |
| Small dental | 1 branch, up to 2 doctors, 5 users | 699 | 6,990 |
| Dental + dermatology (early access) | 1 branch, 2 specialties, up to 4 doctors, 8 users | 1,199 | 11,990 |
| Dental, two branches | 2 branches, up to 4 doctors, 10 users | 1,299 | 12,990 |
| Specialties and branches | Up to 3 branches, 2 specialties, 6 doctors, 15 users | 2,499 | 24,990 |

**Add-ons (proposal, Saudi prices; Egypt at the same ratio)**

| Add-on | Price | Cost to us |
| --- | --- | --- |
| Extra doctor | SAR 99 a month | Seat only |
| Extra branch | SAR 349 a month | Small |
| 1,000 extra utility messages | SAR 79 | About SAR 40 at Meta's Saudi utility rate of SAR 0.0401 a message ([source](https://chatmaxima.com/whatsapp-api-pricing/saudi-arabia/)) |
| Marketing messages (campaigns) | Usage at cost + 30% | SAR 0.2159 a message in Saudi Arabia, $0.0644 in Egypt ([source](https://chatmaxima.com/whatsapp-api-pricing/egypt/)) |
| Extra 50 GB storage | SAR 49 a month | Object storage |
| Priority support | SAR 199 a month | Support time |
| Data migration and training | SAR 1,500 one-time, free on annual plans | Founder or support time |
| Dermatology pack (after beta) | SAR 149 a month | None |

**Revenue streams**

| Stream | Share of revenue in year 3 (base case) | Notes |
| --- | --- | --- |
| Subscriptions | About 90% | Monthly or annual; card or bank transfer; prorated upgrades, downgrades at renewal (built) |
| Usage (messages, storage) | About 3% | Overage and campaigns |
| Add-ons (doctors, branches, specialty packs, priority support) | About 2% | Grows with the specialty modules |
| Onboarding services | About 5% | Migration and training for monthly-plan clinics |
| Later: referral fees from partners | Not modelled | Payment, lab or insurance-claims partners |

Not pursued: per-patient or per-visit fees (punish growth and are hard to explain), and taking a cut of the clinic's payments.

## Go-to-market

Sell founder-led to Saudi dental clinics first (decision D24: Saudi Arabia, then the Gulf, then Egypt and Jordan), using the pilot clinic as the reference and the ZATCA deadline as the reason to act now; let the self-service funnel carry the long tail. The Egyptian packages are ready for when Egypt opens.

**Launch sequence**

1. **Pilot (now to go-live):** one dental clinic, free, in exchange for feedback, a case study and a video testimonial.
2. **Launch cohort (first 90 days after go-live):** 20 to 30 dental clinics at a founder price locked for 12 months, sold by direct outreach and dentist referrals.
3. **Self-service scale:** paid ads and content drive sign-ups to the trial; onboarding checklist and in-app help convert; sales only for multi-branch clinics.
4. **Expansion:** dermatology clinics (module in beta), then multi-specialty polyclinics as specialty modules are added.

**Channels**

| Channel | Why it works for clinics | Cost | Built support |
| --- | --- | --- | --- |
| Dentist referrals | Dentists trust other dentists; clinics cluster by city and university | Low: one month free per referred paid clinic | Leads and funnel tracking in the console |
| Direct outreach (WhatsApp, visits) | Owners decide fast after a 15-minute demo | Founder time | Demo clinic with fictional bilingual data |
| Dental schools, syndicates, conferences | New graduates opening clinics; Saudi Dental Society and Egyptian Dental Syndicate events | Booth and sponsorship | Landing site with specialty explorer |
| Search and social ads (Arabic) | Owners search for "برنامج عيادة أسنان" and ZATCA solutions | Pay per click | Landing site, sign-up, site events |
| Accountants and ZATCA consultants | They are asked which system is compliant | Revenue share 10–15% of first year | Partner tracking: not built |
| Dental suppliers and lab partners | Visit clinics every week | Revenue share | Not built |

**Messages that sell**

- Saudi Arabia: "ZATCA Phase 2 by 1 February 2027 — and your whole clinic in Arabic, from booking to invoice."
- Egypt: "Reminders on WhatsApp, a real dental chart and clean daily cash — for the price of one patient visit a month."

**Sales motion by segment**

| Segment | Motion | Decision maker | Expected cycle |
| --- | --- | --- | --- |
| Solo or small dental clinic | Self-service trial, optional demo call | Owner dentist | Days |
| Multi-doctor or two-branch clinic | Demo plus onboarding call | Owner or manager | 1–3 weeks |
| Multi-branch group, polyclinic | Founder-led sale, data migration, custom domain | Owner, finance manager | 1–3 months |

## Customer relationships

The relationship is self-service by default and human at the three moments that decide retention: setup, the first month-end, and the first problem.

| Stage | What happens | Built in the product | Human effort |
| --- | --- | --- | --- |
| Sign-up and trial | Owner signs up, picks specialty, gets a trial clinic | Self-service sign-up, e-mail verification, trial clinic, demo clinic | None |
| Setup (week 1) | Fees, working hours, doctors, staff invitations, patient import | Setup checklist that blocks billing until fees are set, Excel patient import, invitations | A 30-minute onboarding call for paid plans; data migration as a paid service |
| First month | Reminders flowing, first invoices, first reports | Automations, onboarding checklist, help topics per screen | A check-in call at day 14 and day 30 |
| Ongoing | Daily use, questions, upgrades | In-app help, announcements bell, plan page with usage, support session that the owner must approve | Support by WhatsApp and e-mail in Arabic, business hours Saudi time |
| Renewal | Monthly or annual charge, card expiry, grace period | Subscription billing with retries, grace, reminders, invoices | Call before an annual renewal for clinics on the top tiers |

**Support tiers (proposal)**

| Tier | Channel | Response target | Included in |
| --- | --- | --- | --- |
| Standard | In-app help, e-mail, WhatsApp | Next business day | All plans |
| Priority | WhatsApp and phone, named contact | 4 business hours | Top tier, or paid add-on |
| Onboarding service | Data migration, staff training session | Booked | One-time fee, waived on annual plans |

**Retention levers:** daily habits (today board, reminders) that make the system the clinic's operating rhythm; annual prepay at 10 months' price; the clinic's history, charts and images living in the system; and reliable ZATCA compliance. The clinic can always export all its data (built), which builds trust instead of lock-in.

**Churn risks to watch:** setup never finished (the checklist tracks it), front desk not adopting (watch daily check-ins), a missed payment gateway charge (grace and retries built), and clinics closing or merging.

## Competitive landscape

Egyptian competitors cluster at EGP 600–2,800 a month with generic clinic features; the platform's edge is dental and periodontal depth, Gulf money rules and ZATCA, not a lower price. Saudi competitor prices were not verified for this document.

**Egypt, published prices (checked 3 November 2026)**

| Competitor | Entry | Mid | Top | What they lead with |
| --- | --- | --- | --- | --- |
| [ClinBeam](https://clinbeam.com/pricing) | EGP 599, up to 5 team members | EGP 1,199, up to 20 | EGP 2,499, multi-branch, API and FHIR | Records, prescriptions, invoices, automated messages |
| [Reayaty](https://reayaty.care/) | EGP 299, 1 doctor, 100 active patients; EGP 699 with 100 messages | EGP 1,399, 300 messages, insurance, AI assistant | EGP 2,799, up to 5 doctors, 1,000 messages | Patient app, medication reminders; annual = 10 months; 90-day trial for the first 30 clinics |
| [Tamyaz](https://www.tamyaz.online/ar/systems/clinic-management-system) | EGP 2,000 per branch | EGP 18,000 a year per branch | Quoted | Reception, session packages, staff payroll, clinic website |

The drafted Egyptian packages (EGP 699–2,499) sit in the middle of this range, which is right for a newcomer with deeper dental features.

**Saudi Arabia and the Gulf.** Regional clinic and dental systems compete on Arabic support, NPHIES and ZATCA. Global tools (Cliniko, Jane, Dentally) are English-first and lack ZATCA and Saudi insurance rules. Collecting three to five Saudi price lists (by demo request or vendor quotes) is an open item before D4 is final.

**Where the platform wins and loses**

| Dimension | Platform | Typical competitor |
| --- | --- | --- |
| Arabic-first screens, prints and messages | Native, with an English twin | Often translated or partial |
| Dental depth (odontogram, perio, treatment plans with sessions and fixed prices) | Deep | Basic chart or none |
| Money rules (VAT exemption for Saudi citizens, insurance co-pay, three-decimal currencies) | Built | Varies |
| ZATCA Phase 2 for clinic invoices | In final testing | Some have it |
| Data isolation, audit log, two-factor | Database-level isolation, full audit | Rarely stated |
| NPHIES insurance claims | Not yet | Some Saudi vendors have it |
| Patient mobile app | Not built (WhatsApp instead) | Reayaty has one |
| Track record and references | None yet (pilot) | Established |

## Partners, resources and activities

The business depends on five outside partners (hosting, messaging, payments, tax, legal) and on one inside asset: the product and its spec-driven codebase.

**Key partners**

| Partner | Role | Status | Choice to make |
| --- | --- | --- | --- |
| Cloud host in the Kingdom | Runs the system and keeps data in Saudi Arabia | Oracle Riyadh recommended, Jeddah for backups | Owner picks with counsel |
| Meta (WhatsApp Business Platform) | Reminders, confirmations, prescriptions, campaigns | Integration built; per-clinic numbers via Embedded Signup | Meta app review and business verification |
| SMS and e-mail providers | Fallback channels | Generic HTTP SMS and SMTP drivers built | Pick a Saudi and an Egyptian SMS sender |
| Payment gateway | Card and wallet charges for subscriptions | Sandbox only (decision D7 open) | Moyasar or HyperPay (KSA), Paymob (Egypt), Tap (Gulf) |
| ZATCA (Fatoora) | Clears and receives e-invoices | Built for the platform; clinic e-invoicing in testing | Production onboarding of the platform's seller unit |
| Legal counsel | Terms, DPA, hosting region, Egypt licence | Not engaged yet | Engage before the first paid clinic |
| Channel partners | Accountants, ZATCA consultants, dental suppliers | None yet | Revenue-share terms |

**Key resources**

- The platform: 61 merged features, 23 modules, 6 clinic roles over an 86-pair permission matrix, about 7,700 automated tests, runbooks and an operator console.
- Clinical content: an ICD-10 dental catalogue (202 codes plus symptoms and signs), a drug catalogue and prescription sets, message templates and text suggestions in Arabic and English.
- Brand assets: landing site with an interactive specialty explorer, pricing diagrams for Egypt.
- The pilot clinic and its feedback loop.

**Key activities**

| Activity | Weekly focus |
| --- | --- |
| Sales and onboarding | Demos, setup calls, data imports |
| Support | WhatsApp and e-mail questions, support sessions with owner approval |
| Product | Specialty modules, integrations (NPHIES, payment gateway), feedback from clinics |
| Operations | Releases, backups and restore drills, monitoring, ZATCA rejections |
| Compliance | Legal pack upkeep, data requests, licence renewals |

## Cost structure

Running costs are small and step up with clinic count: about SAR 300 a month for the pilot, SAR 3,000–3,750 at 20–100 clinics; the large costs are people and customer acquisition.

**Hosting (from the hosting plan of 28 October 2026)**

| Stage | Clinics | Monthly cost | Set-up |
| --- | --- | --- | --- |
| Saudi pilot | 1–5 | About $80 (SAR 300) | Oracle Riyadh, one VM, backups in Oracle Jeddah |
| Saudi growth | 20–100 | $800–1,000 (SAR 3,000–3,750) | Split API and worker, managed database option |
| Saudi scale | 100+ | $3,000–4,500 (SAR 11,250–16,900) | Several hosts, managed PostgreSQL and Redis |
| UAE pilot | 1–5 | About $80 | Separate stack |
| Egypt | To size | To size | In Egypt, or abroad with a transfer permit |
| Staging (fictional data only) | — | $40–60 | Hetzner or DigitalOcean |

**Variable costs per clinic per month (assumptions for the model)**

| Cost | Saudi Arabia | Egypt | Basis |
| --- | --- | --- | --- |
| Hosting share | SAR 35 | EGP 200 | Growth-stage cost spread over clinics |
| Included messages (500 utility) | SAR 20 | EGP 90 | Meta utility rate: SAR 0.0401 (Saudi), $0.0036 (Egypt) |
| Payment gateway fees | SAR 14 (2.5%) | EGP 26 (3%) | Typical card rates; to confirm with the chosen gateway |
| Support time | SAR 60 | EGP 175 | One support agent (SAR 8,000 or EGP 25,000 a month) per about 130–140 clinics |

**Fixed and step costs**

| Cost | Amount (assumption) | When |
| --- | --- | --- |
| Legal pack and data-protection work | SAR 60,000 in year 1, then SAR 30,000–40,000 a year | Before the first paid clinic; Egypt licence when Egypt opens |
| First support agent | SAR 84,000 a year | From about 60 paying clinics |
| Sales and second support hire, second maintainer | About SAR 470,000 a year together | Year 3 |
| Customer acquisition | SAR 1,500 per Saudi clinic, SAR 2,000 per Gulf clinic, SAR 250 (about EGP 3,300) per Egyptian clinic | Each new clinic |
| Tools, domains, monitoring | SAR 12,000 a year | Always |

Not included: founder salaries, office, corporate tax, and the owner's own development time.

## Unit economics

A Saudi clinic earns about SAR 420 a month after direct costs (77% margin) and repays its acquisition cost in under 4 months; an Egyptian clinic earns about EGP 380 (44%) and needs about 9 months. Saudi clinics carry the business; Egypt pays only at volume and on low-cost hosting.

| Per clinic, per month | Saudi Arabia (SAR) | Egypt (EGP) |
| --- | --- | --- |
| Average revenue per clinic (net of annual discounts) | 550 | 872 |
| Hosting share | −35 | −200 |
| Included messages | −20 | −90 |
| Payment fees | −14 | −26 |
| Support time | −60 | −175 |
| **Contribution** | **421 (77%)** | **381 (44%)** |
| Acquisition cost per clinic (CAC) | 1,500 | 3,300 (about SAR 250) |
| Months to repay CAC | 3.6 | 8.7 |
| Monthly churn (assumption) | 2% | 3% |
| Lifetime value (contribution × 1 ÷ churn) | 21,050 | 12,700 |
| Lifetime value ÷ CAC | 14 | 4 |

**How the averages are built**

- Saudi: plan mix 50% Starter, 35% Clinic, 15% Multi-branch at the proposed prices = SAR 587 list; 40% of clinics on annual prepay at 10 months brings it to about SAR 548; add-ons and usage round it to SAR 550.
- Egypt: mix 70% Small dental, 20% two branches, 10% the two top packages = EGP 934 list; the same annual share brings it to about EGP 872, about SAR 65 at EGP 50 to the dollar.

**What moves the numbers most**

1. Price and mix: moving 10% of Saudi clinics from Starter to Clinic adds about SAR 35 to the average.
2. Churn: at 4% a month instead of 2%, Saudi lifetime value halves to about SAR 10,500, still 7 times CAC.
3. Support load: if each agent handles 70 clinics instead of 130, Saudi margin falls to about 67%.
4. Egypt hosting: at EGP 500 a clinic instead of 200, Egypt margin falls to about 9%; Egypt must run on low-cost local hosting or share the Saudi stack under a transfer permit.

## Three-year projection

In the base case the business roughly breaks even in 2027, earns about SAR 350,000 before founder pay in 2028, and reaches SAR 2.9 million of yearly recurring revenue by the end of 2029, 80% of it from Saudi clinics.

&#91;embedded content: Model in this document · base case 2027–2029 · Saudi and Gulf SAR 550 a clinic a month, Egypt SAR 65\]

| SAR thousands | 2027 | 2028 | 2029 |
| --- | --- | --- | --- |
| Paying clinics at year end (Saudi / Gulf / Egypt) | 40 / 0 / 30 | 150 / 15 / 120 | 350 / 50 / 300 |
| Subscription and usage revenue | 144 | 735 | 2,028 |
| Onboarding services | 19 | 59 | 112 |
| **Revenue** | **163** | **794** | **2,140** |
| Hosting | 20 | 55 | 160 |
| Messaging | 6 | 23 | 60 |
| Payment fees | 4 | 18 | 51 |
| Support, sales and maintenance staff | 0 | 84 | 468 |
| Customer acquisition | 68 | 218 | 415 |
| Legal and compliance | 60 | 30 | 40 |
| Tools and other | 12 | 12 | 12 |
| **Costs** | **170** | **440** | **1,206** |
| **Operating result (before founder pay and tax)** | **−7** | **354** | **934** |

**Assumptions:** clinic counts are net of churn; revenue in a year is the average of the recurring revenue at its start and end (steady growth); Egypt opens mid-2027 and the Gulf in 2028 (D24 order); 30% of new clinics buy paid onboarding; costs as in the cost structure above. In the low case, hold the year-3 hires until 200 paying clinics.

## Regulation and compliance

Two deadlines shape the launch: Saudi e-invoicing Wave 25 pulls almost every VAT-registered clinic into ZATCA Phase 2 by 1 February 2027, and Egypt's data law becomes enforceable on 1 November 2026, with a licence needed to host Egyptian patient data abroad.

| Rule | What it requires | Where the product stands | Business impact |
| --- | --- | --- | --- |
| **ZATCA e-invoicing, Saudi Arabia** | Phase 2 integration with Fatoora; Wave 25 covers VAT-subject revenue above SAR 187,500 in any of 2022–2025, deadline 1 February 2027 ([source](https://noqta.tn/en/news/zatca-wave-25-e-invoicing-threshold-halved-2026)) | Platform invoices: built. Clinic invoices: feature 063 in final testing (UBL, signing, QR, reporting and clearance) | The strongest selling point for Saudi clinics in the next three months; a reason to switch now |
| **PDPL, Saudi Arabia** | Enforceable since 14 September 2024; health data is sensitive; a risk assessment before continuous transfer of sensitive data abroad; controllers of sensitive data register with the national data governance platform ([source](https://cms.law/en/omn/legal-updates/new-sdaia-rules-and-guidelines-published-as-ksa-s-personal-data-protection-framework-is-now-enforceable)) | Hosting plan keeps patient data in the Kingdom (Oracle Riyadh, backups in Jeddah); tenant export and deletion, data-request register, audit log built | Clinic is the controller, the platform the processor: a data processing agreement is needed in every contract; counsel signs off the region before patient data (owner item HOST-1 / L-2) |
| **Egypt Personal Data Protection Law 151/2020** | Executive regulations (Decision 816/2025) issued 1 November 2025; enforcement from 1 November 2026; licences for controllers and processors; a separate permit for transfers outside Egypt, including cloud ([source](https://cms.law/en/are/legal-updates/egypt-s-pdpl-executive-regulations-issued-one-year-compliance-countdown-begins)) | No Egyptian hosting yet; the system runs on any Docker host, so an Egyptian region or local VPS is a configuration, not a rebuild | Before selling in Egypt: choose Egyptian hosting or obtain a transfer permit; budget the processor licence |
| **Egypt e-receipts (ETA)** | B2C e-receipts rolled out by named lists of taxpayers, phase by phase | Not built | Check whether target clinics are on the ETA lists; an ETA e-receipt connector may become a paid add-on |
| **Insurance claims (NPHIES, Saudi Arabia)** | Insurers increasingly expect electronic claims through NPHIES | Insurance shares and receivables built; no NPHIES connection | Needed for insurance-heavy clinics; a later integration and a higher tier |
| **Clinical software classification** | Prescription safety warnings may be read as clinical decision support | Warnings are advisory; the doctor decides | Ask counsel whether SFDA medical-device rules apply before marketing the safety features |

**Contract pack needed before the first paid clinic:** terms of service, data processing agreement, privacy notice in Arabic and English, service-level and support policy, acceptable use, and a sub-processor list (hosting, messaging, payment gateway).

## Risks and mitigations

The biggest risks are commercial, not technical: selling to price-sensitive clinics with a small team, and getting the legal and payment pieces in place before the first invoice.

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Slow sales: clinics stay on paper or cheap tools | High | High | Launch on the ZATCA deadline; free migration on annual plans; referral credit; a dentist-led pilot story |
| No real payment gateway yet (sandbox only) | Certain until fixed | High | Choose a gateway (Moyasar, HyperPay, Tap, Paymob) before launch; bank transfer is already supported as a fallback |
| Legal pack and data-residency sign-off missing | Medium | High | Counsel engagement before the first paid clinic: terms, DPA, privacy notice, hosting region (HOST-1 / L-2), Egypt transfer permit |
| Egypt pricing too low to cover hosting, messaging and support | Medium | Medium | Messaging billed as usage; annual prepay; keep Egypt on lower-cost hosting; raise prices after launch cohort |
| Small team: support load grows with clinics | High | Medium | Self-service setup, in-app help, a support-session tool; hire a support agent at about 60 clinics |
| A data incident | Low | Very high | Database-level tenant isolation, audit log, two-factor sign-in, encrypted off-site backups, monitoring; an incident runbook exists |
| ZATCA rule changes or rejection in production | Medium | High | Simulation walk with the pilot's real Fatoora login before go-live; monitor rejections; the reporting queue retries |
| Competitors bundle e-invoicing at lower prices | Medium | Medium | Compete on Arabic-first clinical depth (dental chart, perio, prescriptions), not on price alone |
| Currency swings (EGP) | Medium | Medium | Price Egypt in EGP but review twice a year; costs in USD are mostly hosting and messaging |
| Key-person dependency on the owner and AI-assisted development | Medium | High | Spec-driven docs, tests and runbooks already in the repo; document the release process; second maintainer later |

## KPIs, milestones and roadmap

The next 90 days decide the year: close the audit, run the pilot, and open Saudi sales before the ZATCA deadline on 1 February 2027. The Gulf opens in 2028.

&#91;embedded content: Proposed launch roadmap · 8 milestones, Nov 2026 – Dec 2027\]

The pilot ends after five clean working days, daily verified backups and one restore drill (the pilot-exit criteria already written); public launch needs the owner checklist done first.

**KPIs to track from launch**

| KPI | Target, end of 2027 | Why |
| --- | --- | --- |
| Paying clinics | 40 Saudi, 30 Egypt | Base case |
| Trial to paid conversion | 25% | The funnel carries growth after the launch cohort |
| Setup finished within 7 days (required checklist items) | 80% of new clinics | Unfinished setup is the first churn signal |
| Clinics active 4+ days a week | 90% of paying clinics | The system is the clinic's daily habit |
| Monthly clinic churn | 2% or less Saudi, 3% or less Egypt | Drives lifetime value |
| Revenue kept from last year's clinics (net revenue retention) | 100% or more | Upgrades and add-ons offset churn |
| Clinics on annual plans | 40% or more | Cash up front, lower churn |
| Months to repay acquisition cost | 4 or less in Saudi Arabia | Spend stays efficient |
| Support requests per clinic per month | 1.5 or fewer | Keeps support cost per clinic down |
| ZATCA documents rejected | Under 0.5% | Compliance is the promise |
| Monthly availability | 99.5% | Clinics cannot work without it |

The console already computes monthly and yearly recurring revenue, revenue per clinic, churn and trial conversion (spec rule B20), and tracks the lead funnel from first visit to first appointment.

## Open decisions for the owner

Ten decisions stand between the product and the first paid clinic; the first four block revenue outright.

| # | Decision | Recommendation | Blocks |
| --- | --- | --- | --- |
| 1 | Prices (D4) | Saudi SAR 299 / 649 / 1,399, annual at 10 months, founder price for the launch cohort; Egypt packages as drafted | Publishing any plan; the public pricing page |
| 2 | Payment gateway (D7) | One Saudi gateway with mada, Apple Pay and tokenised renewals (Moyasar or HyperPay); Paymob when Egypt opens | Card subscriptions (bank transfer works today) |
| 3 | Hosting region with counsel (D3, HOST-1 / L-2) | Oracle Riyadh, backups in Oracle Jeddah, about SAR 300 a month for the pilot | Any real patient data |
| 4 | Legal pack (LEG-01, L-1 to L-8) | Terms, data processing agreement, privacy notice, retention period, sub-processor list | The first contract |
| 5 | Brand name and domain (D12) | Pick a short Arabic-friendly name before ads and the pricing page; today it is "Clinic System" | Marketing |
| 6 | Market order and Egypt timing (D24) | Keep Saudi first; open Egypt in mid-2027 only after choosing Egyptian hosting or a transfer permit | Egyptian sales |
| 7 | WhatsApp model (D6) and allowances | Own number on paid plans, shared number for trials; allowances 500 / 2,000 / 6,000; campaigns as usage | Message costs |
| 8 | VAT for clinics outside Saudi Arabia | Charge each country's VAT on the platform's invoices (today every clinic is charged Saudi 15%) | Gulf and Egypt invoicing |
| 9 | Custom domains (D9) | Enterprise only, or a paid add-on | Multi-branch upsell |
| 10 | Support hours and the first hire | Arabic support Sunday to Thursday, Saudi hours; hire at about 60 paying clinics | Service promise |

**Facts still to collect:** private-clinic counts (MOH yearbook, CAPMAS), three to five Saudi competitor price lists, the chosen gateway's card fees, and Egyptian hosting quotes.

## Sources

- Repository facts (plans, limits, modules, trial, billing rules B1–B20, hosting plan, Egyptian packages, decision register): the clinic\_system repository at master, 3 November 2026.
- [ZATCA Wave 25 threshold and deadline](https://noqta.tn/en/news/zatca-wave-25-e-invoicing-threshold-halved-2026)
- [Saudi PDPL enforceable framework (CMS)](https://cms.law/en/omn/legal-updates/new-sdaia-rules-and-guidelines-published-as-ksa-s-personal-data-protection-framework-is-now-enforceable)
- [Egypt PDPL executive regulations (CMS)](https://cms.law/en/are/legal-updates/egypt-s-pdpl-executive-regulations-issued-one-year-compliance-countdown-begins)
- [Ministry of Health: 3,253 dental clinics in MOH facilities](https://www.moh.gov.sa/en/ministry/mediacenter/news/pages/news-2023-07-24-001.aspx)
- [WhatsApp rates, Saudi Arabia](https://chatmaxima.com/whatsapp-api-pricing/saudi-arabia/) and [Egypt](https://chatmaxima.com/whatsapp-api-pricing/egypt/) (third-party tracker of Meta's rate card; confirm on Meta's pricing page)
- Competitor pages: [ClinBeam](https://clinbeam.com/pricing), [Reayaty](https://reayaty.care/), [Tamyaz](https://www.tamyaz.online/ar/systems/clinic-management-system)
