# Complete SaaS Deployment, Hosting, Infrastructure & Scaling Guide

## Clinic Management System — From MVP to Enterprise

> **Last Research Date:** September 28, 2026
> **Application:** React + Vite SPA / Express 5 + TypeScript / PostgreSQL / Redis + BullMQ
> **Target:** SaaS serving 1–1000+ clinics

---

## Table of Contents

1. [Application Architecture Analysis](#1-application-architecture-analysis)
2. [Minimum Production Infrastructure](#2-minimum-production-infrastructure)
3. [Deployment Architecture Levels](#3-deployment-architecture-levels)
4. [Hosting Providers](#4-hosting-providers)
5. [Provider Comparison Tables](#5-provider-comparison-tables)
6. [Resource Sizing](#6-resource-sizing)
7. [Scaling & Upgrade Triggers](#7-scaling--upgrade-triggers)
8. [Domain & DNS](#8-domain--dns)
9. [Frontend Deployment](#9-frontend-deployment)
10. [Backend Deployment](#10-backend-deployment)
11. [PostgreSQL Production](#11-postgresql-production)
12. [Redis + BullMQ](#12-redis--bullmq)
13. [File Storage](#13-file-storage)
14. [Docker Production](#14-docker-production)
15. [Nginx / Reverse Proxy](#15-nginx--reverse-proxy)
16. [CI/CD](#16-cicd)
17. [Environments](#17-environments)
18. [Security](#18-security)
19. [Backups & Disaster Recovery](#19-backups--disaster-recovery)
20. [Monitoring & Observability](#20-monitoring--observability)
21. [Performance](#21-performance)
22. [High Availability](#22-high-availability)
23. [Cloud Architecture](#23-cloud-architecture)
24. [VPS Architecture](#24-vps-architecture)
25. [Cost Analysis](#25-cost-analysis)
26. [Provider Lock-In & Migration](#26-provider-lock-in--migration)
27. [Deployment Procedures](#27-deployment-procedures)
28. [Production Checklist](#28-production-checklist)
29. [What the Client Must Provide](#29-what-the-client-must-provide)
30. [Who Owns What](#30-who-owns-what)
31. [Account & Billing Architecture](#31-account--billing-architecture)
32. [Legal / Compliance / Data Location](#32-legal--compliance--data-location)
33. [Real Architecture Recommendations](#33-real-architecture-recommendations)
34. [Upgrade Roadmap](#34-upgrade-roadmap)
35. [Load Testing](#35-load-testing)
36. [Failure Scenarios](#36-failure-scenarios)
37. [Exact Technical Commands](#37-exact-technical-commands)
38. [Sources](#38-sources)
39. [Research Completeness Report](#39-research-completeness-report)

---

## 1. Application Architecture Analysis

### Stack Summary

| Layer | Technology | Version |
|:------|:-----------|:--------|
| Frontend | React 19 + Vite 8 + TailwindCSS 4 | SPA |
| Backend | Express 5 + TypeScript | Node.js 22+ |
| ORM | Prisma 5 | PostgreSQL driver |
| Database | PostgreSQL 15 | Relational |
| Cache/Queue | Redis 7 + ioredis 6 + BullMQ 6 | In-memory |
| Auth | JWT (jsonwebtoken 9) | Access + Refresh tokens |
| File Upload | Multer 2 → local `./uploads` | Disk storage |
| Email | Nodemailer 10 | SMTP |
| i18n | i18next | Multi-language |
| Logging | Winston 3 | Structured logs |
| Validation | express-validator 7 | Input validation |
| Messaging | WhatsApp Business API + SMS | External APIs |

### Complete Infrastructure Component Map

| Component | Why Needed | What Must Be Hosted | Resource Requirements | Scaling Concerns |
|:----------|:-----------|:-------------------|:---------------------|:----------------|
| **React SPA** | User interface | Static files (HTML/JS/CSS) via CDN or web server | Very low (bandwidth only) | Traffic volume, CDN caching |
| **Node.js API** | Business logic, REST API | Node.js process or container | CPU + RAM (1–4 GB baseline) | Concurrent requests, event loop saturation |
| **PostgreSQL** | Persistent data storage | Database server or managed service | RAM + CPU + storage + IOPS | Connection count, data volume, query complexity |
| **Redis** | Cache + BullMQ job queue | Redis instance with persistence | RAM (256 MB–2 GB baseline) | Queue depth, cache size, eviction |
| **BullMQ Workers** | Background jobs (email, SMS, reports) | Separate Node.js process(es) | CPU + RAM | Job throughput, concurrency |
| **File Storage** | Patient documents, images, uploads | Object storage or persistent disk | Storage capacity + bandwidth | File accumulation, backup size |
| **DNS** | Domain name resolution | DNS provider | Minimal | Reliability, TTL management |
| **SSL/TLS** | HTTPS encryption | Certificate authority + termination point | Minimal | Auto-renewal, certificate chain |
| **Reverse Proxy** | SSL termination, routing, security | Nginx/Caddy/Traefik or CDN edge | Low–medium | Request rate, WebSocket support |
| **Monitoring** | Uptime, performance, error tracking | Monitoring platform(s) | Usage-based | Metrics volume, log retention |
| **Backups** | Data recovery, disaster recovery | Backup storage (offsite) | Storage proportional to data | Retention period, frequency |
| **CI/CD** | Automated testing & deployment | CI platform (GitHub Actions, etc.) | Build minutes | Build frequency, parallelism |
| **Email/SMTP** | Transactional emails | SMTP provider or relay | Per-message | Send volume, deliverability |
| **WhatsApp/SMS** | Patient notifications | External API providers | Per-message | Message volume |
| **Logging** | Audit trail, debugging | Log aggregation service | Storage + ingestion | Log volume, retention |
| **Secrets Manager** | Credential security | Vault or provider secrets | Minimal | Access control, rotation |

### Application Process Map

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer"]
        Browser["Browser / React SPA"]
    end

    subgraph EdgeLayer ["Edge Layer"]
        CDN["CDN / Cloudflare"]
        DNS["DNS Provider"]
    end

    subgraph ApplicationLayer ["Application Layer"]
        Nginx["Nginx Reverse Proxy"]
        API["Express API - Port 5000"]
        Worker["BullMQ Worker Process"]
    end

    subgraph DataLayer ["Data Layer"]
        PG[("PostgreSQL 15")]
        Redis[("Redis 7")]
    end

    subgraph ExternalServices ["External Services"]
        SMTP["SMTP Provider"]
        WhatsApp["WhatsApp API"]
        SMS["SMS Gateway"]
        Storage["Object Storage"]
    end

    Browser --> CDN
    CDN --> Nginx
    DNS --> CDN
    Nginx --> API
    API --> PG
    API --> Redis
    API --> Storage
    Redis --> Worker
    Worker --> PG
    Worker --> SMTP
    Worker --> WhatsApp
    Worker --> SMS
```

---

## 2. Minimum Production Infrastructure

### Infrastructure Requirements by Clinic Count

| Specification | 1 Clinic | 5 Clinics | 10 Clinics | 25 Clinics |
|:-------------|:---------|:----------|:-----------|:-----------|
| **CPU** | 1 vCPU | 2 vCPU | 2 vCPU | 2–4 vCPU |
| **RAM** | 2 GB | 2–4 GB | 4 GB | 4–8 GB |
| **Disk** | 20 GB SSD | 40 GB SSD | 40–80 GB NVMe | 80–160 GB NVMe |
| **PostgreSQL RAM** | Shared | Shared | Shared | 1–2 GB dedicated |
| **Redis RAM** | 64 MB | 128 MB | 128–256 MB | 256–512 MB |
| **Estimated DB Size** | < 500 MB | 500 MB–1 GB | 1–3 GB | 3–8 GB |
| **Uploaded Files** | < 1 GB | 1–5 GB | 5–15 GB | 15–40 GB |
| **Concurrent Users** | 1–5 | 5–25 | 10–50 | 25–125 |
| **Requests/sec (peak)** | < 5 | 5–20 | 10–50 | 25–100 |
| **Bandwidth/month** | < 10 GB | 10–50 GB | 50–100 GB | 100–300 GB |
| **Backup Storage** | 1 GB | 3 GB | 5–10 GB | 10–30 GB |
| **Single Server OK?** | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Possible |
| **CDN Necessary?** | ❌ No | ❌ No | Optional | Recommended |
| **Object Storage?** | ❌ No | Optional | Recommended | Recommended |
| **Load Balancer?** | ❌ No | ❌ No | ❌ No | ❌ Not yet |
| **Managed DB?** | ❌ No | ❌ No | Optional | Recommended |

> [!IMPORTANT]
> **Estimation basis**: These figures assume each clinic has 2–5 staff users, 20–100 patient visits/day, typical CRUD operations, and moderate file uploads. Actual requirements depend heavily on usage patterns — always validate with load testing before production launch.

### When Single-Server Becomes Unsafe

A single VPS can safely run all components (Nginx + Node.js API + PostgreSQL + Redis + Workers) when:

- Total RAM usage stays below **75%** of available RAM
- CPU utilization stays below **70%** sustained
- Disk I/O wait stays below **20%**
- PostgreSQL connections remain below **80** concurrent
- Redis memory stays below **75%** of allocated `maxmemory`

**It becomes unsafe when:**
- Any component competes for RAM causing swap usage
- PostgreSQL performance degrades due to shared I/O
- Worker processes block API response times
- Database backup operations impact application performance
- Disk fills beyond **85%** capacity

---

## 3. Deployment Architecture Levels

### Level 0 — Local Development

```mermaid
flowchart LR
    subgraph DeveloperMachine ["Developer Machine"]
        Client["Vite Dev Server :5173"]
        Server["Nodemon / ts-node :5000"]
        PG["Docker: PostgreSQL :5433"]
        RD["Docker: Redis :6379"]
        FS["Local ./uploads"]
    end
    Client --> Server
    Server --> PG
    Server --> RD
    Server --> FS
```

**Current setup (from your `docker-compose.yml`):**
- PostgreSQL 15 via Docker on port 5433
- Redis 7 via Docker on port 6379
- API via `nodemon` with TypeScript
- Frontend via Vite dev server
- File uploads to `./uploads` directory

**Development best practices:**
- Use `.env` files (already in `.gitignore`)
- Docker Compose for data services (already configured)
- Run `npx prisma migrate dev` for schema changes
- Use `npm test` / `vitest` for testing
- Local HTTPS is not required for development (Vite proxies)

---

### Level 1 — Small Production (1–10 Clinics)

```mermaid
flowchart LR
    subgraph Frontend ["Frontend"]
        V["Cloudflare Pages<br/>React SPA"]
    end
    subgraph Backend ["Backend"]
        R["Railway<br/>Express API"]
        RPG["Railway<br/>PostgreSQL"]
        RRD["Railway<br/>Redis"]
    end
    subgraph Storage ["Storage"]
        CF["Cloudflare R2<br/>File Uploads"]
    end
    V --> R
    R --> RPG
    R --> RRD
    R --> CF
```

**Architecture:** PaaS-hosted with managed services
- **Frontend:** Cloudflare Pages (free, unlimited bandwidth)
- **Backend:** Railway (usage-based, ~$20–40/month)
- **Database:** Railway PostgreSQL (included in usage)
- **Redis:** Railway Redis (included in usage)
- **Storage:** Cloudflare R2 (10 GB free, zero egress)
- **Domain:** Cloudflare DNS (free)
- **SSL:** Automatic via providers
- **CI/CD:** GitHub Actions (2,000 free minutes/month)
- **Monitoring:** UptimeRobot (free, 50 monitors) + Sentry (free, 5K errors/month)
- **Backups:** Railway automated + manual pg_dump to R2

**Estimated monthly cost:** $20–40/month

---

### Level 2 — Growing SaaS (10–50 Clinics)

```mermaid
flowchart TD
    subgraph Edge ["Edge"]
        CF["Cloudflare CDN + DNS"]
    end
    subgraph VPS ["VPS: Hetzner CX23/CX33"]
        Nginx["Nginx Reverse Proxy"]
        Docker["Docker Engine"]
        subgraph Containers ["Containers"]
            API["Express API Container"]
            Worker["BullMQ Worker Container"]
            PG["PostgreSQL Container"]
            Redis["Redis Container"]
        end
    end
    subgraph External ["External"]
        R2["Cloudflare R2<br/>Object Storage"]
        Backup["Backblaze B2<br/>Backup Storage"]
    end

    CF --> Nginx
    Nginx --> API
    API --> PG
    API --> Redis
    Redis --> Worker
    Worker --> PG
    API --> R2
    PG -.-> Backup
```

**Architecture:** VPS with Docker + Coolify
- **VPS:** Hetzner CX23 (2 vCPU, 4 GB RAM, ~€5.50/mo) or CX33 (4 vCPU, 8 GB)
- **Management:** Coolify (self-hosted, free) or Docker Compose
- **Frontend:** Served via Nginx from Cloudflare CDN
- **Database:** PostgreSQL in Docker with volume persistence
- **Redis:** Redis in Docker with AOF persistence
- **Storage:** Cloudflare R2
- **Backups:** Automated pg_dump to Backblaze B2
- **Monitoring:** Grafana Cloud (free tier) + UptimeRobot + Sentry

**Estimated monthly cost:** $10–30/month

#### What Triggers the Move from Level 1 to Level 2?

| Trigger | Measurable Threshold | Why It Matters |
|:--------|:--------------------|:---------------|
| **Monthly cost exceeds $50** | Railway bill > $50/mo | VPS provides more resources for less |
| **RAM usage** | Sustained > 80% on Railway | PaaS memory costs scale linearly |
| **Need for persistent disk** | File uploads > 5 GB | Railway filesystem is ephemeral |
| **Database size** | > 2 GB | Railway DB costs increase significantly |
| **Deployment control** | Need custom Nginx config, cron, SSH | PaaS abstracts away OS-level access |
| **Compliance requirements** | Data residency or audit needs | VPS gives control over data location |

---

### Level 3 — Medium SaaS (50–200 Clinics)

```mermaid
flowchart TD
    subgraph Edge ["Edge"]
        CF["Cloudflare CDN + WAF"]
    end
    subgraph LoadBalancer ["Load Balancer"]
        LB["Nginx / HAProxy"]
    end
    subgraph AppServers ["App Servers x2"]
        API1["Express API no. 1"]
        API2["Express API no. 2"]
        W1["Worker no. 1"]
        W2["Worker no. 2"]
    end
    subgraph DataLayer ["Data Layer - Separate"]
        PG[("Managed PostgreSQL<br/>DigitalOcean/Hetzner")]
        Redis[("Managed Redis<br/>or dedicated instance")]
    end
    subgraph Storage ["Storage"]
        R2["Cloudflare R2"]
        B2["Backblaze B2 - Backups"]
    end

    CF --> LB
    LB --> API1
    LB --> API2
    API1 --> PG
    API2 --> PG
    API1 --> Redis
    API2 --> Redis
    Redis --> W1
    Redis --> W2
    API1 --> R2
    API2 --> R2
```

**Key differences from Level 2:**
- **Multiple API instances** behind a load balancer
- **Separate database server** (managed PostgreSQL recommended)
- **Dedicated Redis** (separate from app server)
- **Separate worker processes** (can be scaled independently)
- **CDN required** for frontend assets
- **Structured logging** to centralized service
- **Staging environment** (separate from production)
- **Automated deployments** via CI/CD

**Estimated monthly cost:** $50–150/month

---

### Level 4 — Large Production (200–1000+ Clinics)

```mermaid
flowchart TD
    subgraph AWS ["AWS / Cloud"]
        R53["Route 53 DNS"]
        CFront["CloudFront CDN"]
        ALB["Application Load Balancer"]
        subgraph ECS ["ECS Fargate Cluster"]
            API1["API Task no. 1"]
            API2["API Task no. 2"]
            API3["API Task no. 3"]
            W1["Worker Task no. 1"]
            W2["Worker Task no. 2"]
        end
        RDS[("RDS PostgreSQL<br/>Multi-AZ")]
        EC[("ElastiCache Redis<br/>Cluster")]
        S3["S3 - File Storage"]
        CW["CloudWatch<br/>Monitoring"]
        SM["Secrets Manager"]
        WAF["AWS WAF"]
    end

    R53 --> CFront
    CFront --> ALB
    WAF --> ALB
    ALB --> API1
    ALB --> API2
    ALB --> API3
    API1 --> RDS
    API2 --> RDS
    API3 --> RDS
    API1 --> EC
    API2 --> EC
    API3 --> EC
    EC --> W1
    EC --> W2
    API1 --> S3
    API1 --> SM
    CW --> API1
```

**Key characteristics:**
- **Container orchestration** (ECS Fargate or managed Kubernetes)
- **Multi-AZ database** (automatic failover)
- **Redis cluster** (replication + failover)
- **Auto-scaling** (based on CPU/memory/request count)
- **Infrastructure as Code** (Terraform/CloudFormation)
- **Secrets management** (AWS Secrets Manager / Vault)
- **WAF** (Web Application Firewall)
- **Centralized logging** (CloudWatch / Datadog)
- **Disaster recovery** plan with defined RPO/RTO

**Estimated monthly cost:** $200–1000+/month

#### When Is Kubernetes Justified?

**Kubernetes is NOT justified when:**
- Team has fewer than 10 engineers
- Running fewer than 10 microservices
- Single cloud provider is acceptable
- ECS Fargate or Cloud Run can handle the workload

**Kubernetes IS justified when:**
- Multi-cloud portability is a hard requirement
- Running 20+ microservices with complex networking
- Need for custom operators or CRDs
- Dedicated platform/DevOps team exists

> [!WARNING]
> **Do not adopt Kubernetes prematurely.** The operational cost (engineer time, cluster maintenance, security patching) often slows down feature velocity. ECS Fargate provides 90% of the benefits with 10% of the complexity for most SaaS applications.

---

## 4. Hosting Providers

### Simple PaaS Providers

> **Prices verified on:** September 28, 2026

| Provider | Starting Price | Node.js | PostgreSQL | Redis | Free Tier | Notes |
|:---------|:--------------|:--------|:-----------|:------|:----------|:------|
| **Railway** | $5/mo (Hobby) + usage | ✅ | ✅ Plugin | ✅ Plugin | $5 trial credit | Usage-based: $20/vCPU/mo, $10/GB RAM/mo |
| **Render** | $0 (Hobby) + per-service | ✅ $7/mo starter | ✅ $7/mo | ✅ $10/mo | Free tier (sleeps) | $25/mo Pro workspace for production |
| **Fly.io** | $5/mo (Hobby) + usage | ✅ | ✅ $38/mo managed | Via Upstash | No free tier | Pay-per-second compute |
| **Heroku** | $5/mo (Eco) | ✅ | ✅ $5/mo Essential | Via add-ons | ❌ None | "Sustaining engineering" mode since Feb 2026 |

### VPS Providers

> **Prices verified on:** September 28, 2026. Verify exact current prices on provider websites as they may have changed.

| Provider | Cheapest Plan | Good for 10 Clinics | RAM | CPU | Storage | Bandwidth | Regions |
|:---------|:-------------|:-------------------|:----|:----|:--------|:----------|:--------|
| **Hetzner** | ~€5.50/mo (CX23) | ~€5.50/mo (CX23: 2 vCPU, 4 GB) | 4 GB | 2 shared | 40 GB NVMe | 20 TB | EU, US |
| **DigitalOcean** | $4/mo (Basic) | $12/mo (2 vCPU, 2 GB) | 2 GB | 2 vCPU | 60 GB | 3 TB | Global |
| **Contabo** | ~$5.28/mo (Core) | ~$5.28/mo (4 vCPU, 6 GB) | 6 GB | 4 vCPU | 100 GB SSD | Unlimited* | EU, US, Asia |
| **Hostinger** | ~$5/mo (KVM 1) | ~$5/mo (1 vCPU, 4 GB) | 4 GB | 1 vCPU | 50 GB NVMe | 4 TB | Global |
| **Vultr** | $3.50/mo (IPv4) | $12/mo (2 vCPU, 2 GB) | 2 GB | 2 vCPU | 65 GB | 3 TB | Global |
| **Linode/Akamai** | ~$5/mo (Shared) | ~$12/mo (2 vCPU, 2 GB) | 2 GB | 2 vCPU | 50 GB | 2 TB | Global |

> [!NOTE]
> *Contabo "unlimited" bandwidth is subject to fair use policy. Hostinger requires upfront annual commitment.

### Cloud Providers (Major)

| Provider | Compute | Managed PostgreSQL | Managed Redis | Object Storage | CDN |
|:---------|:--------|:-----------------|:-------------|:--------------|:----|
| **AWS** | EC2, ECS Fargate, App Runner | RDS (from ~$12/mo) | ElastiCache (from ~$12/mo) | S3 | CloudFront |
| **Google Cloud** | Compute Engine, Cloud Run | Cloud SQL (from ~$7/mo dev) | Memorystore (from ~$20/mo) | Cloud Storage | Cloud CDN |
| **Azure** | App Service, Container Apps | Azure DB for PostgreSQL | Azure Cache for Redis | Blob Storage | Azure CDN |

### Frontend / CDN Providers

| Provider | Free Tier | Bandwidth | Custom Domain | Build Limits |
|:---------|:----------|:----------|:-------------|:-------------|
| **Cloudflare Pages** | ✅ Unlimited bandwidth | **Unlimited** | ✅ Free | 500 builds/mo |
| **Vercel** | ✅ (non-commercial only) | 100 GB | ✅ | 6,000 min/mo |
| **Netlify** | ✅ 300 credits/mo | ~15 GB (300 credits) | ✅ | Credit-based |

> [!WARNING]
> **Vercel Hobby plan does NOT allow commercial use.** For a SaaS product, you need the Pro plan ($20/seat/month) or Cloudflare Pages (free for commercial use).

### Object Storage Providers

| Provider | Storage Cost | Egress Cost | API Costs | Free Tier | Best For |
|:---------|:------------|:-----------|:----------|:----------|:---------|
| **Cloudflare R2** | $15/TB/mo | **$0 (free)** | Class A: $4.50/M, B: $0.36/M | 10 GB storage | Web apps (zero egress) |
| **Backblaze B2** | $6.95/TB/mo | Free up to 3x stored | Some API costs | 10 GB storage | Backups, archives |
| **AWS S3** | ~$23/TB/mo | $0.09/GB | $0.005/1K PUT | 5 GB (12 mo) | AWS ecosystem |
| **Wasabi** | $7.99/TB/mo | Free (1:1 ratio) | **$0** | None | Large stable datasets |

### Managed PostgreSQL Providers

| Provider | Starting Price | Max Storage | Backups | HA Available | Notes |
|:---------|:--------------|:-----------|:--------|:-------------|:------|
| **Neon** | $0 (Free) / usage-based | Configurable | ✅ Branching | ✅ | Scale-to-zero, serverless |
| **Supabase** | $0 (Free) / $25/mo Pro | 500 MB free / 8 GB+ | ✅ (paid only) | ❌ (paid plans) | BaaS with extras |
| **Railway** | Usage-based | Configurable | ✅ | ❌ | Simple, integrated |
| **Render** | $7/mo starter | 1 GB free / configurable | ✅ | ❌ | Simple setup |
| **DigitalOcean** | $15/mo | Configurable | ✅ | $30/mo | Good value managed |
| **AWS RDS** | ~$12/mo (db.t4g.micro) | Configurable | ✅ PITR | ✅ Multi-AZ | Enterprise-grade |
| **Google Cloud SQL** | ~$7/mo (shared) | Configurable | ✅ PITR | ✅ | GCP integrated |

### Managed Redis Providers

| Provider | Free Tier | Starting Paid | Persistence | BullMQ Compatible | Notes |
|:---------|:----------|:-------------|:-----------|:-----------------|:------|
| **Upstash** | 500K cmds/mo, 256 MB | $0.20/100K cmds or $10/mo fixed | ✅ | ✅ (TCP mode only) | Serverless, pay-per-use |
| **Redis Cloud** | 30 MB | Usage-based | ✅ | ✅ | Official Redis |
| **Railway** | Usage-based | Part of compute | ✅ | ✅ | Integrated |
| **AWS ElastiCache** | None | ~$12/mo (cache.t4g.micro) | ✅ | ✅ | Enterprise, multi-AZ |
| **DigitalOcean** | None | $15/mo | ✅ | ✅ | Simple managed |

### Monitoring Providers

| Provider | Free Tier | Starting Paid | Best For |
|:---------|:----------|:-------------|:---------|
| **UptimeRobot** | 50 monitors, 5-min intervals | $7/mo (1-min intervals) | Simple uptime monitoring |
| **Better Stack** | 10 monitors, 3-min intervals | $24/mo | Incident management + logs |
| **Sentry** | 5K errors/mo, 1 user | $26/mo (50K errors) | Error tracking + performance |
| **Grafana Cloud** | 10K metrics, 50 GB logs | $19/mo + usage | Full observability stack |
| **Datadog** | 14-day trial | Per-host pricing | Enterprise APM |
| **New Relic** | 100 GB/mo data | Per-GB + per-user | All-in-one APM |

---

## 5. Provider Comparison Tables

### PaaS Comparison for This Project

| Feature | Railway | Render | Fly.io | Heroku |
|:--------|:--------|:-------|:-------|:-------|
| **Monthly cost (10 clinics)** | ~$20–40 | ~$25–45 | ~$25–50 | ~$20–40 |
| **PostgreSQL included** | ✅ Plugin | ✅ Add-on ($7+) | ✅ Managed ($38+) | ✅ Add-on ($5+) |
| **Redis included** | ✅ Plugin | ✅ Add-on ($10+) | Via Upstash | Via add-ons |
| **Persistent disk** | ✅ Volumes ($0.15/GB) | ✅ Persistent disk | ✅ Volumes ($0.15/GB) | ❌ Ephemeral |
| **Custom domain** | ✅ | ✅ | ✅ | ✅ |
| **Auto-deploy from Git** | ✅ | ✅ | ✅ | ✅ |
| **Docker support** | ✅ | ✅ | ✅ | ✅ |
| **Deploy previews** | ✅ | ✅ | ❌ | ✅ (paid) |
| **Scaling** | Manual resize | Manual + autoscale (Pro) | Manual + autoscale | Manual + autoscale |
| **Logs** | ✅ Built-in | ✅ Built-in | ✅ Built-in | ✅ Built-in |
| **Egress costs** | $0.05/GB | $0.15/GB over plan | $0.02/GB (NA/EU) | Included |
| **Region availability** | US, EU | US, EU | Global (35+ regions) | US, EU |
| **Lock-in risk** | Low | Low | Medium | Medium |
| **Active development** | ✅ Active | ✅ Active | ✅ Active | ⚠️ Sustaining mode |

### VPS Comparison for This Project

| Feature | Hetzner | DigitalOcean | Contabo | Vultr |
|:--------|:--------|:-------------|:--------|:------|
| **Price (4 GB RAM)** | ~€5.50/mo | $24/mo | ~$5.28/mo | ~$18/mo |
| **Price (8 GB RAM)** | ~€10/mo | $48/mo | ~$5.28/mo (6 GB) | ~$36/mo |
| **CPU quality** | Good shared | Good | Budget (noisy neighbor risk) | Good |
| **Storage type** | NVMe SSD | Regular SSD / Premium NVMe | SSD / NVMe | SSD / NVMe |
| **Bandwidth** | 20 TB included | 2–6 TB | "Unlimited" (fair use) | 2–4 TB |
| **Snapshots** | €0.012/GB/mo | $0.05/GB/mo | ~$2/mo add-on | $0.05/GB/mo |
| **Backups** | 20% of server cost | 20% of server cost | ~$2/mo add-on | 20% of server cost |
| **Managed DB** | ❌ | ✅ ($15/mo+) | ❌ | ✅ ($15/mo+) |
| **Object storage** | ✅ | ✅ Spaces ($5/mo) | ✅ ($2.49/mo) | ✅ |
| **Private networking** | ✅ Free | ✅ Free | ✅ | ✅ Free |
| **Best for** | Best value | Best ecosystem | Cheapest raw specs | Flexible options |

---

## 6. Resource Sizing

### Backend (Node.js API + Workers)

| Clinics | API Instances | vCPU/Instance | RAM/Instance | Worker Instances | Concurrency |
|:--------|:-------------|:-------------|:------------|:----------------|:-----------|
| 10 | 1 | 1 shared | 512 MB–1 GB | 1 (same process or separate) | 5–10 |
| 25 | 1 | 1–2 shared | 1 GB | 1 | 10–20 |
| 50 | 1–2 | 2 shared | 1–2 GB | 1 | 15–30 |
| 100 | 2 | 2 vCPU | 2 GB | 1–2 | 20–50 |
| 250 | 2–4 | 2 vCPU | 2–4 GB | 2 | 30–80 |
| 500 | 4–6 | 2–4 vCPU | 4 GB | 2–4 | 50–150 |
| 1000 | 6–10 | 4 vCPU | 4–8 GB | 4–8 | 100–300 |

### PostgreSQL

| Clinics | CPU | RAM | Storage | Connections | Connection Pooling |
|:--------|:----|:----|:--------|:-----------|:------------------|
| 10 | 1 shared | 1 GB (shared) | 5–10 GB | 20–50 | Optional |
| 25 | 1–2 shared | 2 GB | 10–20 GB | 30–80 | Recommended |
| 50 | 2 vCPU | 4 GB | 20–50 GB | 50–100 | Required |
| 100 | 2–4 vCPU | 8 GB | 50–100 GB | 80–150 | Required (PgBouncer) |
| 250 | 4 vCPU | 16 GB | 100–250 GB | 100–200 | Required + replicas |
| 500 | 4–8 vCPU | 32 GB | 250–500 GB | 150–300 | Required + replicas |
| 1000 | 8–16 vCPU | 64 GB | 500 GB–1 TB | 200–500 | Required + replicas |

**Key PostgreSQL settings to tune:**
- `shared_buffers` = 25% of total RAM
- `effective_cache_size` = 50–75% of total RAM
- `max_connections` = Keep conservative (100–300); use PgBouncer for pooling

### Redis

| Clinics | Max Memory | Persistence | Use Case |
|:--------|:----------|:-----------|:---------|
| 10 | 64–128 MB | AOF (appendonly) | Cache + BullMQ queues |
| 25 | 128–256 MB | AOF | Cache + BullMQ queues |
| 50 | 256–512 MB | AOF | Cache + BullMQ queues |
| 100 | 512 MB–1 GB | AOF + RDB | Cache + BullMQ + sessions |
| 250 | 1–2 GB | AOF + RDB | Dedicated instance |
| 500 | 2–4 GB | AOF + RDB | Dedicated, consider replication |
| 1000 | 4–8 GB | AOF + RDB | Cluster mode, replication |

> [!IMPORTANT]
> Redis for BullMQ **must** use `maxmemory-policy noeviction`. If Redis evicts keys, queue integrity is compromised.

### Storage (Files + Backups)

| Clinics | Uploaded Files (est.) | DB Backups (7-day) | Total Storage | Monthly Growth |
|:--------|:---------------------|:------------------|:-------------|:---------------|
| 10 | 5–15 GB | 1–3 GB | 10–20 GB | 1–3 GB/mo |
| 50 | 25–75 GB | 5–15 GB | 40–100 GB | 5–15 GB/mo |
| 100 | 50–150 GB | 10–30 GB | 80–200 GB | 10–25 GB/mo |
| 500 | 250–750 GB | 50–150 GB | 400 GB–1 TB | 50–100 GB/mo |
| 1000 | 500 GB–1.5 TB | 100–300 GB | 0.8–2 TB | 100–200 GB/mo |

### Frontend

The React SPA build output (`dist/`) is typically **1–10 MB** of static files. Frontend hosting requires negligible compute — it is purely a file-serving and CDN concern. The primary resource is **bandwidth**, not CPU/RAM. Cloudflare Pages provides unlimited bandwidth at no cost, making it the ideal choice at any scale.

> [!WARNING]
> **These sizing estimates are approximations.** Actual capacity depends on: query complexity, payload sizes, caching effectiveness, upload frequency, report generation patterns, and concurrent usage peaks. **Load testing is required** to validate real requirements (see [Section 35](#35-load-testing)).

---

## 7. Scaling & Upgrade Triggers

### Resource Monitoring Thresholds

| Metric | Monitor How | ⚠️ Warning | 🔴 Critical | Action |
|:-------|:-----------|:-----------|:-----------|:-------|
| **CPU utilization** | `top`, Grafana, provider dashboard | > 70% sustained (15 min) | > 85% sustained | Add instances or upgrade CPU |
| **Memory utilization** | `free -m`, monitoring | > 75% used | > 85% used (swap active) | Upgrade RAM or add instances |
| **Swap usage** | `swapon -s` | Any sustained swap | > 100 MB swap | **Immediately upgrade RAM** |
| **Disk utilization** | `df -h` | > 75% | > 85% | Expand disk or migrate files to object storage |
| **Disk IOPS** | `iostat` | I/O wait > 15% | I/O wait > 30% | Upgrade to NVMe or separate DB |
| **PostgreSQL CPU** | `pg_stat_activity` | > 60% sustained | > 80% | Optimize queries, then upgrade |
| **PostgreSQL connections** | Provider dashboard / query | > 70% of max_connections | > 85% of max_connections | Implement PgBouncer, then increase limit |
| **Query latency (p95)** | Application logs, pg_stat | > 100 ms | > 500 ms | Add indexes, optimize queries |
| **API response time (p95)** | Application monitoring | > 200 ms | > 1000 ms | Profile bottleneck, scale |
| **HTTP error rate** | Monitoring (5xx) | > 1% | > 5% | Investigate immediately |
| **Redis memory** | `INFO memory` | > 70% of maxmemory | > 85% | Increase maxmemory, upgrade instance |
| **BullMQ queue depth** | bull-board, metrics | > 1000 waiting jobs | > 5000 waiting | Add worker instances |
| **Worker job latency** | Metrics | > 30 sec for time-sensitive | > 5 min | Add concurrency or workers |
| **File storage growth** | `du -sh`, monitoring | > 75% of disk | > 85% | Migrate to object storage |
| **Bandwidth** | Provider dashboard | > 70% of plan limit | > 90% | Upgrade plan or add CDN |

---

## 8. Domain & DNS

### Recommended Domain Architecture

```
clinicapp.com                    → Marketing/landing page
app.clinicapp.com                → React SPA (main application)
api.clinicapp.com                → Express API
status.clinicapp.com             → Status page
```

### DNS Record Types Required

| Record Type | Purpose | Example |
|:-----------|:--------|:--------|
| **A** | Points domain to IPv4 address | `api.clinicapp.com → 1.2.3.4` |
| **AAAA** | Points domain to IPv6 address | `api.clinicapp.com → 2001:db8::1` |
| **CNAME** | Alias one domain to another | `app.clinicapp.com → your-app.pages.dev` |
| **MX** | Mail server routing | `clinicapp.com → mail.provider.com` |
| **TXT** | Verification, SPF, DKIM, DMARC | `v=spf1 include:mailprovider.com ~all` |

### Email Authentication (Required for Deliverability)

- **SPF**: `v=spf1 include:your-smtp-provider.com ~all`
- **DKIM**: Provider-specific TXT record for email signing
- **DMARC**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@clinicapp.com`

### Domain Registrar Recommendations

| Registrar | .com Price | Renewal Price | DNS Quality | Best For |
|:----------|:----------|:-------------|:-----------|:---------|
| **Cloudflare** | ~$10.46/yr (at-cost) | Same (no markup) | World-class (integrated CDN) | Developers, lowest cost |
| **Porkbun** | ~$10–12/yr | Transparent, competitive | Good | Balance of price + UX |
| **Namecheap** | ~$9–13/yr (promo) | Higher than initial | Good | Beginners, bundled services |

### SSL/TLS Certificates

- **Cloudflare (proxied):** Free, automatic SSL — **recommended for most setups**
- **Let's Encrypt (Certbot):** Free, automatic renewal — **required for VPS without Cloudflare**
- **Provider-managed:** Vercel, Netlify, Railway all provide automatic SSL

---

## 9. Frontend Deployment

### Build Process

```bash
cd client
npm ci                           # Install exact dependencies from lockfile
npm run build                    # Runs: tsc -b && vite build
# Output: client/dist/           # Static HTML, JS, CSS files
```

### Environment Variables

Create `.env.production` or set via provider dashboard:
```bash
VITE_API_URL=https://api.clinicapp.com/api/v1
```

> [!IMPORTANT]
> Vite embeds `VITE_*` environment variables at **build time**, not runtime. You must rebuild the frontend whenever `VITE_API_URL` changes.

### SPA Routing — The Refresh Problem

React Router uses client-side routing. When a user refreshes on `/dashboard`, the server must return `index.html` (not a 404). This requires server-side configuration:

**Cloudflare Pages:** Automatic — handles SPA routing by default.

**Vercel (`vercel.json`):**
```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

**Netlify (`public/_redirects`):**
```
/*    /index.html   200
```

**Nginx:**
```nginx
location / {
    root /opt/clinic/client/dist;
    index index.html;
    try_files $uri $uri/ /index.html;
}
```

### Deployment by Provider

#### Cloudflare Pages (Recommended)
1. Connect GitHub repository
2. Set build command: `cd client && npm ci && npm run build`
3. Set build output directory: `client/dist`
4. Add environment variable: `VITE_API_URL`
5. Configure custom domain
6. SSL and CDN are automatic

#### VPS (Nginx)
1. Build locally or on server
2. Copy `dist/` to `/opt/clinic/client/dist`
3. Configure Nginx with `try_files` fallback
4. SSL via Certbot

---

## 10. Backend Deployment

### Build Process

```bash
cd server
npm ci                           # Install exact dependencies
npx prisma generate              # Generate Prisma Client
npm run build                    # Runs: tsc && node scripts/copy-locales.cjs
# Output: server/dist/           # Compiled JavaScript
```

### Production Startup Flow

```
npm ci --omit=dev                 # Production dependencies only
npx prisma generate              # Generate Prisma client
npx prisma migrate deploy        # Run pending migrations (safe for production)
node dist/server.js              # Start the application
```

### PM2 Configuration (VPS)

```javascript
// ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'clinic-api',
      script: 'dist/server.js',
      instances: 'max',
      exec_mode: 'cluster',
      env_production: {
        NODE_ENV: 'production',
        PORT: 5000
      },
      max_memory_restart: '512M'
    },
    {
      name: 'clinic-worker',
      script: 'dist/worker.js',
      instances: 1,
      exec_mode: 'fork',
      env_production: {
        NODE_ENV: 'production'
      }
    }
  ]
};
```

### Graceful Shutdown (Required)

```typescript
const gracefulShutdown = async (signal: string) => {
  console.log(`Received ${signal}. Shutting down...`);
  server.close();
  await prisma.$disconnect();
  await redis.quit();
  await worker.close();
  process.exit(0);
};
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
setTimeout(() => process.exit(1), 10000); // Force after 10s
```

### Health Check Endpoint

```typescript
app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    await redis.ping();
    res.status(200).json({ status: 'healthy' });
  } catch (error) {
    res.status(503).json({ status: 'unhealthy' });
  }
});
```

---

## 11. PostgreSQL Production

### Managed vs Self-Hosted Decision

| Factor | Self-Hosted (Docker/VPS) | Managed Service |
|:-------|:----------------------|:----------------|
| **Cost** | Cheapest (included in VPS) | $7–50+/mo |
| **Setup effort** | Medium | Low |
| **Backups** | Manual (cron + pg_dump) | Automatic |
| **HA/Failover** | Manual | Built-in (with HA plan) |
| **Best for** | 1–50 clinics, budget priority | 50+ clinics, reliability priority |

### Prisma Connection Management

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")       // Pooled URL for queries
  directUrl = env("DIRECT_DATABASE_URL") // Direct URL for migrations
}
```

**Pool size formula:**
```
pool_per_instance = (max_connections - 30 reserved) / number_of_app_instances
```

> [!CAUTION]
> **Never** run `prisma migrate dev` in production. Always use `prisma migrate deploy`.

---

## 12. Redis + BullMQ

### Critical Redis Settings for BullMQ

```
maxmemory-policy noeviction    # MANDATORY - never evict queue data
appendonly yes                 # AOF persistence for durability
maxmemory 256mb                # Adjust based on sizing table
requirepass <strong-password>  # Authentication
```

### BullMQ Worker Requirements

```typescript
const connection = new IORedis({
  host: process.env.REDIS_HOST,
  port: parseInt(process.env.REDIS_PORT || '6379'),
  maxRetriesPerRequest: null,  // MANDATORY for BullMQ
});

const worker = new Worker('email', processor, {
  connection,
  concurrency: 5,
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
});
```

---

## 13. File Storage

### Why Local Storage Is Dangerous

| Risk | Severity |
|:-----|:---------|
| PaaS ephemeral filesystem (files deleted on redeploy) | 🔴 Critical |
| No redundancy (disk failure = permanent loss) | 🔴 Critical |
| Multi-instance incompatible (file on server A not on server B) | 🔴 Critical |
| No CDN (files served through API, consuming CPU) | ⚠️ High |
| Disk space limits (fills up, crashes all services) | 🔴 Critical |

### Migration to Object Storage

**Recommended: Cloudflare R2** — zero egress fees, S3-compatible API, 10 GB free.

**Migrate when:**
- **Immediately** if deploying to PaaS (Railway, Render, Fly.io)
- **Before exceeding 5 GB** of uploads on VPS
- **Before adding a second API instance**

---

## 14. Docker Production

### Recommended Dockerfile

```dockerfile
# syntax=docker/dockerfile:1.4

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma/
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate && npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -g 1001 -S nodejs && adduser -S -u 1001 -G nodejs nodejs
COPY package.json package-lock.json ./
COPY prisma ./prisma/
RUN npm ci --omit=dev && npx prisma generate && npm cache clean --force
COPY --from=builder --chown=nodejs:nodejs /app/dist ./dist
COPY --from=builder --chown=nodejs:nodejs /app/prisma ./prisma
USER nodejs
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://localhost:5000/health').then(r=>{if(!r.ok)throw 1}).catch(()=>process.exit(1))"
EXPOSE 5000
CMD ["node", "dist/server.js"]
```

### Production Docker Compose

```yaml
services:
  api:
    build: { context: ./server, dockerfile: Dockerfile }
    environment:
      NODE_ENV: production
      DATABASE_URL: postgresql://postgres:${DB_PASSWORD}@postgres:5432/clinic_system
      REDIS_HOST: redis
    ports: ["5000:5000"]
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
    restart: unless-stopped
    deploy: { resources: { limits: { memory: 1G, cpus: '1.0' } } }

  worker:
    build: { context: ./server, dockerfile: Dockerfile }
    command: ["node", "dist/worker.js"]
    environment:
      NODE_ENV: production
      DATABASE_URL: postgresql://postgres:${DB_PASSWORD}@postgres:5432/clinic_system
      REDIS_HOST: redis
    restart: unless-stopped

  postgres:
    image: postgres:15-alpine
    environment: { POSTGRES_PASSWORD: "${DB_PASSWORD}", POSTGRES_DB: clinic_system }
    volumes: [postgres_data:/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 10s
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    command: redis-server --maxmemory 256mb --maxmemory-policy noeviction --appendonly yes --requirepass ${REDIS_PASSWORD}
    volumes: [redis_data:/data]
    healthcheck:
      test: ["CMD", "redis-cli", "-a", "${REDIS_PASSWORD}", "ping"]
    restart: unless-stopped

  nginx:
    image: nginx:alpine
    ports: ["80:80", "443:443"]
    volumes:
      - ./client/dist:/usr/share/nginx/html:ro
      - ./nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro
      - certbot_data:/etc/letsencrypt:ro
    depends_on: [api]
    restart: unless-stopped

volumes:
  postgres_data:
  redis_data:
  certbot_data:
```

---

## 15. Nginx / Reverse Proxy

### Production Configuration

```nginx
limit_req_zone $binary_remote_addr zone=api:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=login:10m rate=5r/m;

upstream clinic_api {
    server 127.0.0.1:5000;
    keepalive 64;
}

server {
    listen 80;
    server_name app.clinicapp.com api.clinicapp.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name app.clinicapp.com;
    ssl_certificate /etc/letsencrypt/live/clinicapp.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/clinicapp.com/privkey.pem;
    server_tokens off;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;

    root /opt/clinic/client/dist;
    index index.html;

    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
    location / { try_files $uri $uri/ /index.html; }

    gzip on;
    gzip_types text/plain text/css application/json application/javascript;
}

server {
    listen 443 ssl http2;
    server_name api.clinicapp.com;
    ssl_certificate /etc/letsencrypt/live/clinicapp.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/clinicapp.com/privkey.pem;
    server_tokens off;
    client_max_body_size 20M;

    location / {
        limit_req zone=api burst=60 nodelay;
        proxy_pass http://clinic_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/v1/auth/login {
        limit_req zone=login burst=10 nodelay;
        proxy_pass http://clinic_api;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /health { proxy_pass http://clinic_api; access_log off; }
}
```

---

## 16. CI/CD

### GitHub Actions Workflow

```yaml
name: Deploy
on:
  push:
    branches: [main, staging]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:15-alpine
        env: { POSTGRES_PASSWORD: test, POSTGRES_DB: clinic_test }
        ports: ['5432:5432']
        options: --health-cmd pg_isready --health-interval 10s --health-timeout 5s --health-retries 5
      redis:
        image: redis:7-alpine
        ports: ['6379:6379']

    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm, cache-dependency-path: "server/package-lock.json\nclient/package-lock.json" }
      - run: npm ci
        working-directory: server
      - run: npx prisma generate && npx prisma migrate deploy
        working-directory: server
        env: { DATABASE_URL: "postgresql://postgres:test@localhost:5432/clinic_test" }
      - run: npm test
        working-directory: server
        env: { DATABASE_URL: "postgresql://postgres:test@localhost:5432/clinic_test", REDIS_HOST: localhost, JWT_SECRET: test-secret }
      - run: npm ci && npm test
        working-directory: client
```

> [!WARNING]
> Always review Prisma migration SQL before deploying. Check for destructive operations (column drops, table renames).

---

## 17. Environments

| Environment | URL | Database | Branch |
|:-----------|:----|:---------|:-------|
| Development | localhost | Local Docker | feature/* |
| Staging | staging.clinicapp.com | Separate staging DB | staging |
| Production | app.clinicapp.com | Production DB | main |

> [!CAUTION]
> **Never share databases between environments.** A migration bug in staging should never corrupt production data.

---

## 18. Security

### Security Checklist

#### Infrastructure
- [ ] SSH keys only — disable password authentication
- [ ] Disable root login
- [ ] Firewall (UFW) — allow only 22, 80, 443
- [ ] Fail2Ban installed and active
- [ ] Automatic security updates enabled
- [ ] Database and Redis not exposed to internet

#### Application
- [ ] HTTPS everywhere (TLS 1.2+)
- [ ] Security headers (Helmet + Nginx)
- [ ] CORS restricted to frontend domain
- [ ] Rate limiting (API: 30 req/s, login: 5 req/min)
- [ ] Input validation on all endpoints
- [ ] JWT secret ≥ 64 bytes (`openssl rand -base64 64`)
- [ ] Short-lived access tokens (15 min)
- [ ] File upload validation (MIME type, size, extension)
- [ ] Dependency auditing (`npm audit`)
- [ ] Docker non-root user

### VPS Hardening Commands

```bash
# Create non-root user
adduser deploy && usermod -aG sudo deploy

# Disable password auth + root login
sudo sed -i 's/PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo sed -i 's/PermitRootLogin yes/PermitRootLogin no/' /etc/ssh/sshd_config
sudo systemctl restart sshd

# Firewall
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow ssh && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw --force enable

# Fail2Ban + auto-updates
sudo apt install -y fail2ban unattended-upgrades
sudo systemctl enable fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades
```

---

## 19. Backups & Disaster Recovery

### Backup Strategy

| Component | Method | Frequency | Retention | Storage |
|:----------|:-------|:----------|:----------|:--------|
| **PostgreSQL** | `pg_dump` compressed | Every 6 hours | 30 days | Cloudflare R2 / Backblaze B2 |
| **PostgreSQL (large)** | pgBackRest / WAL-G (PITR) | Continuous WAL + daily base | 7-day PITR | S3/R2 |
| **Redis** | RDB + AOF auto | Every 15 min | 7 days | Local + copy to S3 |
| **File uploads** | Already on R2/S3 | Continuous | Indefinite | Object storage |
| **VPS snapshot** | Provider snapshot | Weekly | 4 snapshots | Provider |

### Automated Backup Script

```bash
#!/bin/bash
# /opt/clinic/scripts/backup-db.sh
set -euo pipefail
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="clinic_db_${TIMESTAMP}.dump"
PGPASSWORD="${DB_PASSWORD}" pg_dump -h localhost -U postgres -d clinic_system -Fc -f "/tmp/${BACKUP_FILE}"
rclone copy "/tmp/${BACKUP_FILE}" "r2:clinic-backups/postgres/"
rm "/tmp/${BACKUP_FILE}"
rclone delete "r2:clinic-backups/postgres/" --min-age 30d
```

```cron
0 */6 * * * /opt/clinic/scripts/backup-db.sh >> /var/log/clinic/backup.log 2>&1
```

### RPO and RTO

| Metric | Small Deployment | Production |
|:-------|:----------------|:-----------|
| **RPO** (max data loss) | 6 hours | 5 minutes (WAL) |
| **RTO** (max downtime) | 2–4 hours | 15–30 minutes |

---

## 20. Monitoring & Observability

### Monitoring Stack by Stage

| Stage | Uptime | Errors | Metrics | Cost |
|:------|:-------|:-------|:--------|:-----|
| 1–10 clinics | UptimeRobot (free) | Sentry (free) | Provider dashboard | $0/mo |
| 10–50 clinics | UptimeRobot + Better Stack | Sentry Team ($26) | Grafana Cloud (free) | $26–50/mo |
| 50–200 clinics | Better Stack | Sentry Business | Grafana Cloud Pro | $100–300/mo |
| 200+ clinics | Better Stack / PagerDuty | Sentry + APM | Grafana / Datadog | $300+/mo |

---

## 21. Performance

### Optimization Priority Order

1. **Database indexes** — biggest impact with `EXPLAIN ANALYZE`
2. **Connection pooling** — PgBouncer or Prisma connection limits
3. **Redis caching** — cache frequently read, rarely changed data
4. **CDN for frontend** — offload static asset serving
5. **API compression** — gzip/brotli via Nginx
6. **Pagination** — never return unbounded result sets
7. **Background jobs** — move slow operations to BullMQ workers
8. **Query optimization** — fix N+1 queries
9. **Horizontal scaling** — add instances only after optimization

---

## 22. High Availability

### Understanding the Difference

| Concept | Purpose | Example |
|:--------|:--------|:--------|
| **Backup** | Recover data after loss | pg_dump to S3 every 6 hours |
| **High Availability** | Minimize downtime during failures | Multi-AZ DB with auto-failover |
| **Disaster Recovery** | Resume after catastrophic events | Full rebuild from backups |

These are **not interchangeable**.

### HA Requirements by Scale

| Clinics | Acceptable Downtime | HA Level |
|:--------|:-------------------|:---------|
| 1–10 | Hours | Single server + backups |
| 10–50 | 1–2 hours | Single server + auto backups + monitoring |
| 50–200 | < 30 minutes | Multiple instances + managed DB HA |
| 200+ | < 5 minutes | Multi-AZ, LB, managed DB HA, auto-failover |

---

## 23. Cloud Architecture

### AWS Service Mapping

| Your Need | AWS | GCP | Azure |
|:----------|:----|:----|:------|
| DNS | Route 53 | Cloud DNS | Azure DNS |
| CDN | CloudFront | Cloud CDN | Azure CDN |
| Frontend | S3 + CloudFront | Cloud Storage + CDN | Blob Storage + CDN |
| Backend | ECS Fargate / App Runner | Cloud Run | App Service |
| Database | RDS PostgreSQL | Cloud SQL | Azure DB for PostgreSQL |
| Redis | ElastiCache | Memorystore | Azure Cache for Redis |
| Storage | S3 | Cloud Storage | Blob Storage |
| Secrets | Secrets Manager | Secret Manager | Key Vault |
| Monitoring | CloudWatch | Cloud Monitoring | Azure Monitor |
| WAF | AWS WAF | Cloud Armor | Azure WAF |

### AWS Cost Estimate (10 Clinics)

| Service | Monthly Cost |
|:--------|:-------------|
| App Runner / ECS Fargate | ~$5–15 |
| RDS PostgreSQL (db.t4g.micro) | ~$12 |
| ElastiCache Redis (cache.t4g.micro) | ~$12 |
| S3 + CloudFront | ~$1–3 |
| Route 53 + Secrets Manager | ~$3 |
| **Total** | **~$33–45/month** |

> [!NOTE]
> Excludes data transfer, ALB, CloudWatch, NAT Gateway — can add $10–30/mo.

---

## 24. VPS Architecture

### Complete VPS Architecture

```
Internet → Cloudflare (DNS + CDN + DDoS)
    ↓
┌─── VPS (Hetzner CX23, Ubuntu 24.04) ───┐
│  Nginx (ports 80, 443, SSL/Certbot)     │
│    ↓                                     │
│  Docker Engine                           │
│    ├─ API Container (:5000)              │
│    ├─ Worker Container (BullMQ)          │
│    ├─ PostgreSQL (:5432)                 │
│    └─ Redis (:6379)                      │
└──────────────────────────────────────────┘
    ↓                    ↓
Cloudflare R2        Backblaze B2
(File Uploads)       (DB Backups)
```

### Component Separation Timeline

| Component | Separate when... |
|:----------|:----------------|
| PostgreSQL | DB > 10 GB, need HA/PITR, or > 50 clinics |
| Redis | Multiple API instances, or > 50 clinics |
| Workers | Workers delay API responses, or heavy processing |
| File storage | Always use object storage for production |

---

## 25. Cost Analysis

### Monthly Cost Summary

| Clinics | Cheapest Viable | Recommended Production |
|:--------|:---------------|:---------------------|
| **1–10** | $7–10/mo (VPS) or $20–40 (PaaS) | $10–40/mo |
| **10–50** | $9–15/mo | $40–65/mo |
| **50–200** | $65–80/mo | $150–200/mo |
| **200–500** | $260–400/mo | $350–650/mo |
| **500–1000** | $700–1500/mo | $1000–2500/mo |

### Hidden Costs to Watch

| Cost | Where It Hides | Mitigation |
|:-----|:--------------|:-----------|
| **Egress/bandwidth** | AWS S3, cloud providers | Use Cloudflare R2 (zero egress) |
| **NAT Gateway** | AWS data processing | Use VPC endpoints |
| **IPv4 addresses** | AWS ($3.60/mo each) | Minimize public IPs |
| **Overage pricing** | Vercel, Netlify, Render | Set spending caps |
| **Build minutes** | GitHub Actions (Windows/macOS) | Cache, use Linux runners |
| **Log ingestion** | Datadog, CloudWatch | Sample logs, filter noise |

---

## 26. Provider Lock-In & Migration

### Migration Difficulty

| From → To | Difficulty | Downtime |
|:----------|:----------|:---------|
| Railway → VPS | 🟢 Easy | 30 min–2 hr |
| Railway → AWS | 🟡 Medium | 1–4 hr |
| VPS → AWS | 🟡 Medium | 1–4 hr |
| AWS → GCP | 🔴 Hard | 4–8 hr |

### Reducing Lock-In

1. **Use Docker** — containers deploy anywhere
2. **Use S3-compatible storage** — R2, B2, Wasabi same API
3. **Use standard PostgreSQL** — no provider extensions
4. **Use environment variables** — provider-agnostic config
5. **Document deployment procedures**

---

## 27. Deployment Procedures

### A. Cloudflare Pages + Railway (30 min)

1. Create Railway project → Add PostgreSQL + Redis plugins
2. Connect GitHub repo → Set build/start commands
3. Add env vars (JWT_SECRET, CORS, SMTP, storage)
4. Deploy frontend on Cloudflare Pages
5. Configure custom domains + monitoring

### B. VPS + Docker + Coolify (1–2 hours)

1. Provision Hetzner CX23, Ubuntu 24.04
2. Install Coolify: `curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash`
3. Add PostgreSQL, Redis, app via Coolify dashboard
4. Configure env vars, DNS, SSL (auto via Coolify)
5. Deploy frontend on Cloudflare Pages
6. Set up backups + monitoring

### C. VPS + Nginx + PM2 (2–3 hours)

See [Section 37](#37-exact-technical-commands) for full commands.

### D. AWS Production (4–8 hours)

VPC → RDS → ElastiCache → ECR → ECS Cluster → ALB → CloudFront → Route 53 → Secrets Manager → CloudWatch

---

## 28. Production Checklist

### Infrastructure
- [ ] Server provisioned and hardened
- [ ] Database with strong password
- [ ] Redis with `noeviction` + password
- [ ] Object storage configured
- [ ] DNS + SSL active
- [ ] Firewall (only 22, 80, 443)

### Application
- [ ] `NODE_ENV=production`
- [ ] `JWT_SECRET` generated (64+ bytes)
- [ ] CORS restricted
- [ ] Rate limiting configured
- [ ] Health check endpoint
- [ ] Graceful shutdown

### Security
- [ ] SSH keys only, root disabled
- [ ] Fail2Ban active
- [ ] DB/Redis not public
- [ ] `npm audit` clean

### Operations
- [ ] Automated backups tested
- [ ] Uptime monitoring active
- [ ] Error tracking active
- [ ] Rollback procedure documented

### Business
- [ ] Domain under client ownership
- [ ] Hosting under client billing
- [ ] Recovery email = client's
- [ ] Developer has collaborator (not owner) access

---

## 29. What the Client Must Provide

| Item | Purpose |
|:-----|:--------|
| Domain name | Application URL |
| Cloudflare/hosting accounts | Infrastructure billing |
| Payment method | Monthly costs |
| SMTP provider account | Transactional emails |
| WhatsApp/SMS API credentials | Patient messaging |
| Company information | Legal/compliance |
| Brand assets | Logo, colors |
| Data privacy requirements | Compliance decisions |

---

## 30. Who Owns What

| Item | Client Owns? | Developer Manages? | Provider Hosts? |
|:-----|:------------|:------------------|:---------------|
| Domain | ✅ | Usually configures | No |
| Hosting account | ✅ (billing) | Creates and manages | Yes |
| Database data | ✅ | Manages | If managed service |
| Source code | ✅ | Writes and maintains | No |
| API keys | ✅ | Configures | No |
| Billing | ✅ | Can have read access | Provider charges |
| Backups | ✅ | Configures | Storage provider |
| Recovery email | ✅ (must be client's) | — | — |

---

## 31. Account & Billing Architecture

> [!CAUTION]
> **Never put production infrastructure under the developer's personal account.** If the relationship ends, the client loses access to their infrastructure.

### Correct Setup

1. Client creates accounts using **company email**
2. Client adds developer as **collaborator/team member**
3. Client's **credit card** on file
4. Client's **email** is recovery email
5. Developer **documents everything**

---

## 32. Legal / Compliance / Data Location

> [!WARNING]
> This section provides **technical recommendations**, not legal advice.

### Technical Requirements (All Clinic Systems)

| Requirement | Implementation |
|:-----------|:--------------|
| Encryption at rest | PostgreSQL on encrypted volumes; R2/S3 server-side encryption |
| Encryption in transit | TLS 1.2+ on all connections |
| Access control | RBAC in application |
| Audit logging | Log all data access/modifications with user ID + timestamp |
| Data residency | Host in same region as patients (verify local laws) |
| Backup encryption | Encrypt all backups |

### Provider Compliance

| Provider | HIPAA BAA | GDPR | SOC 2 |
|:---------|:----------|:-----|:------|
| AWS | ✅ | ✅ | ✅ |
| Google Cloud | ✅ | ✅ | ✅ |
| Azure | ✅ | ✅ | ✅ |
| Hetzner | ❌ | ✅ (EU) | ❌ |
| DigitalOcean | ✅ (paid) | ✅ | ✅ |
| Railway | ❌ | ❌ Limited | ❌ |

---

## 33. Real Architecture Recommendations

### Architecture A — Cheapest Sensible Production (1–10 clinics)

**Hetzner VPS + Cloudflare Pages + R2 + B2**

- Monthly cost: **~$7–10**
- Advantages: Cheapest; full control; Docker-portable
- Disadvantages: Single point of failure; manual management

### Architecture B — Recommended for 10–50 Clinics

**Hetzner VPS + Coolify + DigitalOcean Managed PostgreSQL + Upstash Redis + Cloudflare**

- Monthly cost: **~$35–50**
- Advantages: Managed DB; easy deployment; separated concerns
- Disadvantages: Multiple providers

### Architecture C — Production with Higher Reliability (50–200 clinics)

**2x VPS + DO Load Balancer + DO Managed PostgreSQL HA + DO Managed Redis + Cloudflare**

- Monthly cost: **~$100–180**
- Advantages: HA database; load-balanced API; zero-downtime deploys
- Disadvantages: Higher cost; more infrastructure

### Architecture D — Large SaaS (200–1000+ clinics)

**AWS ECS Fargate + RDS Multi-AZ + ElastiCache + S3 + CloudFront + WAF**

- Monthly cost: **~$400–1500+**
- Advantages: Enterprise-grade; auto-scaling; HIPAA-eligible
- Disadvantages: Highest cost; requires cloud expertise

---

## 34. Upgrade Roadmap

| Clinics | Infrastructure | Trigger to Upgrade | Monthly Cost | Next Step |
|:--------|:-------------|:------------------|:------------|:---------|
| **1–10** | Single VPS + Cloudflare | PaaS cost > $50/mo | $7–40 | Add managed DB |
| **10–25** | VPS + Coolify + R2 | DB > 5 GB, need HA | $15–50 | Move PG to managed |
| **25–50** | VPS + Managed DB + Redis | CPU > 70%, need zero-downtime | $40–80 | Add 2nd VPS + LB |
| **50–100** | 2x VPS + LB + Managed services | Auto-scaling or compliance needed | $80–180 | Evaluate cloud |
| **100–250** | Cloud (ECS/Cloud Run) | Significant traffic growth | $150–400 | Read replicas, CDN |
| **250–500** | Cloud + Multi-AZ + replicas | 99.9%+ SLA needed | $400–800 | Auto-scaling, WAF |
| **500–1000** | Full cloud + auto-scaling | Enterprise clients | $800–2500 | Multi-region |

---

## 35. Load Testing

### Recommended: k6

```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 10 },
    { duration: '5m', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const loginRes = http.post(`${__ENV.BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ email: 'test@clinic.com', password: 'testpass' }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  check(loginRes, { 'login ok': (r) => r.status === 200 });
  const token = loginRes.json('data.accessToken');

  const patients = http.get(`${__ENV.BASE_URL}/api/v1/patients?page=1&limit=20`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  check(patients, { 'patients ok': (r) => r.status === 200 });
  sleep(1);
}
```

### Key Scenarios to Test
1. Login flow (50–100 concurrent)
2. Patient CRUD under sustained load
3. Appointment scheduling with conflicts
4. File uploads (10+ simultaneous, 20 MB each)
5. Report generation (heavy DB queries)
6. Queue 1000+ background jobs
7. 4-hour soak test (memory leaks)

---

## 36. Failure Scenarios

| Scenario | Detection | Response | Recovery | Prevention |
|:---------|:----------|:---------|:---------|:-----------|
| Server down | UptimeRobot alert | Check provider status | Reboot or provision new | Auto-restart, monitoring |
| Database down | Health check 503 | Check PG logs | Restart; restore if corrupted | Managed DB with HA |
| Redis down | Queue stalls | Restart Redis | AOF restore; jobs re-process | Managed Redis; AOF |
| Disk full | 85% alert | Clean logs/temp files | Expand disk; move to R2 | Monitoring; log rotation |
| Domain expires | DNS check fails | Renew immediately | 30-day grace usually | Auto-renewal; reminders |
| SSL expires | SSL check | `certbot renew` | Auto with Certbot timer | Verify cron; use Cloudflare |
| Deployment breaks | Error spike | Rollback previous version | Fix code; re-deploy | Staging env; health checks |
| Migration fails | Startup error | Revert migration; restore backup | Corrective migration | Test in staging; backup first |
| DB corruption | Query errors | Stop writes; assess | Restore from backup/PITR | Regular backups; PITR |
| Credential leak | GitHub scanning alerts | Rotate ALL secrets immediately | Audit logs; revoke sessions | Never commit secrets |
| Traffic spike | CPU/memory alerts | Enable CDN; scale instances | Add instances; optimize | CDN; rate limiting |
| DDoS | Unusual traffic | Cloudflare "Under Attack" mode | Block IPs; rate limiting | Cloudflare proxy; WAF |
| Storage provider fails | Upload errors | Temporary local fallback | Wait; re-upload failed | Retry logic; multi-region |
| Provider outage | Status page alerts | Wait or failover | Restore to different provider | Multi-provider; backups |

---

## 37. Exact Technical Commands

### VPS Initial Setup

```bash
# Update + secure
sudo apt update && sudo apt upgrade -y
sudo apt install -y ufw fail2ban unattended-upgrades curl git

# Firewall
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw --force enable

# Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER

# Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Nginx + Certbot
sudo apt install -y nginx certbot python3-certbot-nginx
sudo certbot --nginx -d app.clinicapp.com -d api.clinicapp.com

# PM2
sudo npm install -g pm2

# rclone (for backups to R2/B2)
curl https://rclone.org/install.sh | sudo bash
```

### Docker Operations

```bash
docker compose -f docker-compose.prod.yml up -d          # Start all
docker compose -f docker-compose.prod.yml logs -f api     # View logs
docker compose -f docker-compose.prod.yml restart api     # Restart
docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy  # Migrate
docker compose -f docker-compose.prod.yml exec postgres psql -U postgres -d clinic_system  # DB shell
docker compose -f docker-compose.prod.yml exec redis redis-cli -a $REDIS_PASSWORD INFO memory  # Redis check
```

### Backup & Restore

```bash
# Backup
docker compose exec postgres pg_dump -U postgres -Fc clinic_system > backup_$(date +%Y%m%d).dump
rclone copy backup_*.dump r2:clinic-backups/

# Restore
docker compose exec -T postgres pg_restore -U postgres -d clinic_system --clean --if-exists < backup.dump

# Check sizes
docker compose exec postgres psql -U postgres -d clinic_system -c "SELECT pg_size_pretty(pg_database_size('clinic_system'));"
```

---

## 38. Sources

### Official Pricing Pages
- Railway: https://railway.app/pricing
- Render: https://render.com/pricing
- Fly.io: https://fly.io/pricing
- Vercel: https://vercel.com/pricing
- Cloudflare Pages: https://pages.cloudflare.com
- Cloudflare R2: https://developers.cloudflare.com/r2/pricing
- Hetzner: https://hetzner.com/cloud
- DigitalOcean: https://digitalocean.com/pricing
- AWS RDS: https://aws.amazon.com/rds/postgresql/pricing
- AWS Fargate: https://aws.amazon.com/fargate/pricing
- AWS ElastiCache: https://aws.amazon.com/elasticache/pricing
- Neon: https://neon.com/docs/introduction/pricing
- Supabase: https://supabase.com/pricing
- Upstash: https://upstash.com/pricing
- Sentry: https://sentry.io/pricing
- Backblaze B2: https://backblaze.com/cloud-storage/pricing

### Technical Documentation
- Prisma Connection Management: https://prisma.io/docs/guides/performance-and-optimization/connection-management
- BullMQ Production: https://docs.bullmq.io/guide/going-to-production
- PostgreSQL Tuning: https://pgtune.leopard.in.ua
- Docker Best Practices: https://docs.docker.com/develop/develop-images/guidelines
- k6 Load Testing: https://k6.io/docs
- Coolify: https://coolify.io/docs

---

## 39. Research Completeness Report

### Project Analyzed
SaaS clinic management system: React + Vite / Express 5 + TypeScript / PostgreSQL 15 / Redis 7 + BullMQ / JWT auth / local file uploads / i18n / SMTP + WhatsApp + SMS.

### Infrastructure Covered
Frontend hosting, backend compute, PostgreSQL, Redis, BullMQ workers, file/object storage, DNS, SSL/TLS, reverse proxy, CDN, load balancers, monitoring, backups, CI/CD, secrets management, container orchestration, email, WAF.

### Hosting Providers Investigated
**PaaS:** Railway, Render, Fly.io, Heroku | **VPS:** Hetzner, DigitalOcean, Contabo, Vultr, Linode/Akamai, Hostinger | **Cloud:** AWS, GCP, Azure | **Frontend/CDN:** Cloudflare Pages, Vercel, Netlify | **Storage:** Cloudflare R2, Backblaze B2, AWS S3, Wasabi | **Database:** Neon, Supabase, Railway, Render, DigitalOcean, AWS RDS, Google Cloud SQL | **Redis:** Upstash, Redis Cloud, Railway, ElastiCache, DigitalOcean | **Monitoring:** UptimeRobot, Better Stack, Sentry, Grafana Cloud, Datadog, New Relic | **Self-hosted PaaS:** Coolify, CapRover, Dokku

### Scaling Stages
Level 0 (Dev) → Level 1 (1–10, PaaS) → Level 2 (10–50, VPS) → Level 3 (50–200, multi-server) → Level 4 (200–1000+, cloud)

### Pricing Verification
All prices researched September 28, 2026. Notable: Hetzner had 30–37% increases in 2026; Vercel Hobby prohibits commercial use; Heroku in sustaining mode; Fly.io 20% memory increase Oct 2026.

### Important Assumptions
1. Each clinic: 2–5 staff, 20–100 visits/day
2. Moderate file uploads (documents, not large media)
3. Standard CRUD with moderate query complexity
4. Business-hours traffic distribution
5. Monolith architecture (not microservices)

### Information That Could Not Be Verified
1. Exact Hetzner CX23 pricing (region-dependent; check console)
2. Contabo exact current specs (frequent plan changes)
3. Hostinger renewal pricing (only promo rates public)
4. Application-specific DB query patterns (requires profiling)

### Open Questions Requiring Client Decisions
1. Which jurisdiction's data protection laws apply?
2. Is HIPAA compliance required? (narrows provider choices significantly)
3. Expected file upload volume per clinic?
4. Acceptable downtime (SLA requirement)?
5. Budget ceiling for infrastructure?
6. Multi-tenancy: database-level or application-level?
7. WhatsApp/SMS provider selection?
8. Staging environment needed from day one?

### Recommended Load Tests
1. Login: 50–100 concurrent users
2. Patient CRUD under sustained load
3. Concurrent appointment booking
4. Simultaneous file uploads (10+, 20 MB each)
5. Report generation (heavy queries)
6. Queue 1000+ background jobs
7. 4-hour soak test for memory leaks

### Last Research Date
**September 28, 2026**
