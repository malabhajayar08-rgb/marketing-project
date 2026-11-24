# Lumen Marketing System

A complete, production-ready marketing platform with landing page, user dashboard, admin dashboard, and Express + SQLite backend. Deployable to AWS via Terraform.

## Features

- **Landing page** (`index.html`) — Hero, features, pricing, testimonials, contact form, auth modals
- **Dog marketing page** (`dog.html`) — Pet-focused marketing site with products, services, care tips
- **User dashboard** (`user.html`) — Protected dashboard showing user's own leads/submissions
- **Admin dashboard** (`admin.html`) — Full CRUD for campaigns, leads, analytics, and stats
- **Backend** (`server.js` + `database.js`) — Express REST API with SQLite, auth (register/login), lead management
- **Infrastructure** (`terraform/`) — AWS EC2, VPC, Nginx, PM2, SSL, Route 53 domain support

---

## Project Structure

```
marketing/
├── index.html              # Main landing page
├── dog.html                # Dog/pet marketing page
├── user.html               # Protected user dashboard
├── admin.html              # Admin dashboard
├── system.css              # Shared design system
├── system.js               # Shared frontend logic (auth, forms, nav)
├── user.js                 # User dashboard logic
├── admin.js                # Admin dashboard logic
├── server.js               # Express backend API
├── database.js             & SQLite schema & initialization
├── package.json            & Node.js dependencies
├── .gitignore              & Git ignore rules
├── README.md               & This file
└── terraform/
    ├── main.tf             & AWS infrastructure (VPC, EC2, SG, Route 53)
    ├── variables.tf        & Input variables
    ├── terraform.tfvars    & YOUR config (domain, email, key, repo)
    ├── terraform.tfvars.example & Template to copy
    ├── userdata.sh.tpl     & EC2 bootstrap script
    └── DEPLOY.md           & Detailed deployment guide
```

---

## Quick Start (Local Development)

```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start

# 3. Open in browser
# http://localhost:3000         - Main marketing site
# http://localhost:3000/dog.html - Dog marketing page
# http://localhost:3000/user.html - User dashboard (requires login)
# http://localhost:3000/admin.html - Admin dashboard (requires login)
```

**Default admin account:** `admin@lumen.io` / `admin123` (seeded automatically)

---

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/dashboard/stats` | Dashboard statistics |
| GET | `/api/campaigns` | List all campaigns |
| GET | `/api/campaigns/:id` | Get single campaign |
| POST | `/api/campaigns` | Create campaign |
| PUT | `/api/campaigns/:id` | Update campaign |
| DELETE | `/api/campaigns/:id` | Delete campaign |
| GET | `/api/leads` | List all leads (admin) |
| GET | `/api/leads?user_id=X` | List leads for a user |
| POST | `/api/leads` | Create lead (from website form) |
| PUT | `/api/leads/:id/status` | Update lead status |
| GET | `/api/analytics` | Analytics over time |
| POST | `/api/auth/register` | Register new user |
| POST | `/api/auth/login` | Login user |
| GET | `/api/auth/me?token=X` | Verify session |

---

## Deploy to AWS (Terraform)

### Prerequisites

1. **AWS account** with access keys configured (`aws configure`)
2. **Terraform installed** (https://developer.hashicorp.com/terraform/install)
3. **GitHub repository** with this code pushed
4. **EC2 Key Pair** created in AWS Console (EC2 → Key Pairs)
5. **Domain name** (optional, for custom domain + SSL)

### Steps

```bash
# 1. Copy the variables template
cd marketing/terraform
cp terraform.tfvars.example terraform.tfvars

# 2. Edit terraform.tfvars with your values
#    - key_name: Your EC2 key pair name
#    - git_repo: Your GitHub repo URL
#    - domain_name: malabha.com (or your domain)
#    - admin_email: malabhajay08@gmail.com

# 3. Initialize and deploy
terraform init
terraform plan
terraform apply -auto-approve
```

### What Gets Deployed

- **VPC** with public subnet and internet gateway
- **Security Group** — HTTP (80), HTTPS (443), SSH (22)
- **EC2 t3.micro instance** running Ubuntu 22.04
- **Nginx** reverse proxy (port 80 → Node.js 3000)
- **PM2** process manager (keeps app running)
- **Node.js 24** + your app code from GitHub
- **SQLite database** (`lumen.db`)
- **Route 53** DNS records (if domain provided)
- **Let's Encrypt SSL** via Certbot (if domain provided)

### Access After Deploy

- **HTTP:** `http://<ec2-public-dns>` or `http://<elastic-ip>`
- **HTTPS:** `https://malabha.com` (if domain configured)
- **SSH:** `ssh -i your-key.pem ubuntu@<public-ip>`

---

## Authentication Flow

1. **Landing page** → "Sign in" or "Sign up" modal
2. **Register** → POST `/api/auth/register` → returns token + user
3. **Login** → POST `/api/auth/login` → returns token + user
4. **Token stored** in `localStorage` as `lumen_token` and `lumen_user`
5. **Redirect** to `user.html` (user dashboard)
6. **User dashboard** verifies token via `GET /api/auth/me`
7. **Admin dashboard** (`admin.html`) is separate — full CRUD access

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Node.js server port |
| `NODE_ENV` | `production` | Application environment |

---

## Database

SQLite database file: `lumen.db` (auto-created on first run)

Tables:
- `users` — User accounts (id, name, email, password, role, created_at)
- `campaigns` — Marketing campaigns (id, name, status, channel, budget, metrics, dates)
- `leads` — Form submissions (id, name, email, company, plan, message, source, user_id, status, created_at)
- `analytics` — Time-series analytics (id, campaign_id, date, impressions, clicks, spend, conversions)

---

## Scripts

```bash
npm start      # Start the production server
npm install    # Install dependencies
```

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/your-feature`)
3. Commit your changes (`git commit -m 'Add feature'`)
4. Push to the branch (`git push origin feature/your-feature`)
5. Open a Pull Request

---

## License

MIT License

---

## Support

For deployment issues, see `terraform/DEPLOY.md` for the full troubleshooting guide.
