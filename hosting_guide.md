# 🏥 Clinic System — Hosting Guide (SaaS, starting with ~10 clinics)

## Your Stack at a Glance

| Layer | Tech | What needs hosting |
|-------|------|--------------------|
| **Frontend** | React + Vite (SPA) | Static files (HTML/JS/CSS) |
| **Backend** | Express 5 + TypeScript | Node.js process |
| **Database** | PostgreSQL 15 | Managed or self-hosted DB |
| **Cache / Queue** | Redis 7 + BullMQ | Redis instance |
| **File Storage** | Local `./uploads` dir | Persistent disk or object storage |

---

## Option 1: 🆓 Railway / Render *(Best to start — cheapest)*

> [!TIP]
> **Best for:** Launching fast, validating with your first 10 clinics, minimal DevOps.

### Architecture

```mermaid
graph LR
    A[Vercel / Netlify<br/>React SPA] --> B[Railway / Render<br/>Express API]
    B --> C[Railway / Render<br/>PostgreSQL]
    B --> D[Railway / Render<br/>Redis]
    B --> E[Cloudinary / S3<br/>File Uploads]
```

### Setup Steps

**Frontend → Vercel (free tier)**
1. Push `client/` to a GitHub repo (or use a monorepo)
2. Connect to [Vercel](https://vercel.com)
3. Set build command: `npm run build`
4. Set output directory: `dist`
5. Add env var: `VITE_API_URL=https://your-api.railway.app/api/v1`

**Backend → Railway (~$5/month)**
1. Go to [railway.app](https://railway.app), create a project
2. Add a **Node.js** service pointing to `server/`
3. Add a **PostgreSQL** plugin → copies `DATABASE_URL` automatically
4. Add a **Redis** plugin → get `REDIS_HOST`, `REDIS_PORT`
5. Set remaining env vars (JWT_SECRET, SMTP, etc.)
6. Build command: `npm run build && npx prisma migrate deploy`
7. Start command: `npm start`

**File Uploads → Cloudinary or AWS S3**
- Railway's filesystem is **ephemeral** — uploaded files get wiped on redeploy
- Switch `STORAGE_DRIVER` to `s3` or `cloudinary` (requires a small code change)

### Cost Estimate (10 clinics)

| Service | Cost |
|---------|------|
| Vercel (frontend) | **Free** |
| Railway Hobby (API) | **$5/mo** |
| Railway PostgreSQL | **$5/mo** (1 GB included) |
| Railway Redis | **$5/mo** |
| Cloudinary (uploads) | **Free** (25 GB bandwidth) |
| **Total** | **~$15/month** |

---

## Option 2: 🖥️ VPS *(Full control, great value)*

> [!TIP]
> **Best for:** When you want full control, predictable costs, and room to grow.

### Recommended Providers

| Provider | Cheapest VPS | Good for 10 clinics |
|----------|-------------|---------------------|
| [Hetzner](https://hetzner.com) | €3.79/mo (2 vCPU, 2 GB) | €7.11/mo (2 vCPU, 4 GB) |
| [DigitalOcean](https://digitalocean.com) | $6/mo (1 vCPU, 1 GB) | $12/mo (2 vCPU, 2 GB) |
| [Contabo](https://contabo.com) | €4.50/mo (4 vCPU, 6 GB) | Same tier works |
| [Hostinger VPS](https://hostinger.com) | $5/mo (2 vCPU, 2 GB) | $9/mo (2 vCPU, 4 GB) |

### Architecture

```mermaid
graph TD
    subgraph VPS["Ubuntu VPS ($7-12/mo)"]
        N[Nginx Reverse Proxy<br/>+ SSL via Certbot]
        N --> API[Express API :5000]
        API --> PG[(PostgreSQL)]
        API --> RD[(Redis)]
        N --> Static[React Static Files]
    end
    DNS[Your Domain<br/>clinic.yourdomain.com] --> N
```

### Setup Steps

```bash
# 1. Provision a VPS (Ubuntu 22.04+)
# 2. SSH in and install dependencies
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx certbot python3-certbot-nginx

# 3. Install Node.js 20+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# 4. Install PostgreSQL
sudo apt install -y postgresql postgresql-contrib
sudo -u postgres createuser --interactive  # create your user
sudo -u postgres createdb clinic_system

# 5. Install Redis
sudo apt install -y redis-server
sudo systemctl enable redis-server

# 6. Clone your repo
git clone https://github.com/your-repo/clinic_system.git /opt/clinic
cd /opt/clinic

# 7. Build the backend
cd server
cp .env.example .env   # fill in production values
npm ci --production
npm run build
npx prisma migrate deploy
npm run seed  # optional: seed initial admin

# 8. Build the frontend
cd ../client
echo "VITE_API_URL=https://yourdomain.com/api/v1" > .env
npm ci
npm run build

# 9. Use PM2 to run the server
sudo npm install -g pm2
cd /opt/clinic/server
pm2 start dist/server.js --name clinic-api
pm2 save
pm2 startup  # auto-start on reboot

# 10. Configure Nginx (see config below)
# 11. SSL with Certbot
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

**Nginx config** (`/etc/nginx/sites-available/clinic`):
```nginx
server {
    server_name yourdomain.com www.yourdomain.com;

    # Serve React SPA
    root /opt/clinic/client/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # Proxy API requests
    location /api/ {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 20M;  # match MAX_FILE_SIZE
    }

    # Serve uploaded files
    location /uploads/ {
        alias /opt/clinic/server/uploads/;
        expires 30d;
        add_header Cache-Control "public, immutable";
    }
}
```

### Cost Estimate

| Item | Cost |
|------|------|
| Hetzner CX22 (2 vCPU, 4 GB) | **€7/mo** |
| Domain name | **~$10/year** |
| **Total** | **~$8/month** |

> [!IMPORTANT]
> You're responsible for **backups, updates, and security patches** on a VPS. Set up automated PostgreSQL backups with `pg_dump` on a cron job.

---

## Option 3: ☁️ Cloud PaaS (AWS / GCP / Azure)

> [!TIP]
> **Best for:** When you need enterprise-grade reliability, auto-scaling, and managed services.

### AWS Architecture (Recommended for SaaS)

```mermaid
graph LR
    CF[CloudFront CDN] --> S3[S3 Bucket<br/>React SPA]
    CF --> ALB[Application<br/>Load Balancer]
    ALB --> ECS[ECS Fargate<br/>Express API]
    ECS --> RDS[(RDS PostgreSQL)]
    ECS --> EC[ElastiCache<br/>Redis]
    ECS --> S3U[S3 Bucket<br/>File Uploads]
```

### Services Mapping

| Your Need | AWS | GCP | Azure |
|-----------|-----|-----|-------|
| Frontend hosting | S3 + CloudFront | Cloud Storage + CDN | Blob Storage + CDN |
| Backend | ECS Fargate / App Runner | Cloud Run | App Service |
| PostgreSQL | RDS | Cloud SQL | Azure Database for PostgreSQL |
| Redis | ElastiCache | Memorystore | Azure Cache for Redis |
| File uploads | S3 | Cloud Storage | Blob Storage |
| Domain + SSL | Route53 + ACM | Cloud DNS | Azure DNS |

### Cost Estimate (10 clinics)

| Service | AWS Cost |
|---------|----------|
| App Runner (API) | ~$5-15/mo |
| RDS PostgreSQL (db.t4g.micro) | ~$15/mo |
| ElastiCache (t4g.micro) | ~$12/mo |
| S3 + CloudFront | ~$1/mo |
| **Total** | **~$35-45/month** |

> [!WARNING]
> Cloud providers are the **most expensive** option. Only go here if you need strict uptime SLAs, compliance, or auto-scaling. For 10 clinics, it's overkill.

---

## Option 4: 🐳 Docker-Based (Coolify / CapRover on a VPS)

> [!TIP]
> **Best for:** The "VPS with Railway's ease of use" experience. Self-hosted PaaS.

You already have a [docker-compose.yml](file:///d:/Programing/Projects/clinic_system/docker-compose.yml) — extend it for production:

### Extended `docker-compose.prod.yml`

```yaml
version: '3.8'

services:
  api:
    build:
      context: ./server
      dockerfile: Dockerfile
    environment:
      NODE_ENV: production
      DATABASE_URL: postgresql://postgres:${DB_PASSWORD}@postgres:5432/clinic_system
      REDIS_HOST: redis
      REDIS_PORT: 6379
    ports:
      - "5000:5000"
    depends_on:
      - postgres
      - redis
    volumes:
      - uploads:/app/uploads
    restart: always

  postgres:
    image: postgres:15-alpine
    environment:
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_DB: clinic_system
    volumes:
      - postgres_data:/var/lib/postgresql/data
    restart: always

  redis:
    image: redis:7-alpine
    volumes:
      - redis_data:/data
    restart: always

  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./client/dist:/usr/share/nginx/html
      - ./nginx.conf:/etc/nginx/conf.d/default.conf
      - certbot_data:/etc/letsencrypt
    depends_on:
      - api
    restart: always

volumes:
  postgres_data:
  redis_data:
  uploads:
  certbot_data:
```

### Tools

| Tool | What it does |
|------|-------------|
| [Coolify](https://coolify.io) | Free, self-hosted Vercel/Netlify alternative. Git push → auto deploy |
| [CapRover](https://caprover.com) | Self-hosted PaaS with one-click apps (Postgres, Redis) |
| [Dokku](https://dokku.com) | Mini Heroku on your VPS |

### Cost: Same as VPS (~$7-12/mo)

---

## 🏆 My Recommendation for Your Situation

Given you're building a **SaaS starting with ~10 clinics**:

### Phase 1: Launch & Validate (0–10 clinics) → **Railway + Vercel**
- Fastest time to market
- ~$15/mo, zero DevOps
- Focus on product, not infrastructure

### Phase 2: Growing (10–50 clinics) → **VPS with Docker (Hetzner)**
- Migrate when Railway costs creep up or you need more control
- ~$8-15/mo for much more resources
- Use Coolify for easy deployments

### Phase 3: Scale (50+ clinics) → **AWS / Cloud PaaS**
- When you need auto-scaling, multi-region, compliance
- Higher cost justified by revenue

---

## ⚙️ Things You MUST Do Before Going Live

> [!CAUTION]
> Do NOT skip these for a production SaaS.

| Task | Why |
|------|-----|
| **Set a strong `JWT_SECRET`** | Use `openssl rand -base64 64` to generate one |
| **Enable HTTPS (SSL)** | Certbot (free) or Cloudflare proxy |
| **Set `NODE_ENV=production`** | Disables debug info, enables optimizations |
| **Configure CORS** | Restrict to your frontend domain only |
| **Set up DB backups** | Automated daily `pg_dump` to S3 or local |
| **Rate limiting** | Protect login/API endpoints from abuse |
| **Move file uploads to S3/Cloudinary** | Local disk isn't reliable on most platforms |
| **Set up monitoring** | [UptimeRobot](https://uptimerobot.com) (free) or [BetterStack](https://betterstack.com) |
| **Add a custom domain** | `app.yourclinic.com` looks professional |
| **Environment variables** | Never commit `.env` — use your host's env var system |

---

## 📁 Files You'll Need to Add for Production

1. **`server/Dockerfile`** — Containerize the backend
2. **`client/Dockerfile`** or just `npm run build` → deploy `dist/` as static
3. **`nginx.conf`** — Reverse proxy config
4. **`.github/workflows/deploy.yml`** — CI/CD pipeline (optional but recommended)

Want me to create any of these files for you?
