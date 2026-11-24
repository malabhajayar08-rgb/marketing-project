# Lumen Marketing System — AWS Deployment Guide

This Terraform setup deploys the marketing system to AWS EC2 with:
- VPC, subnet, internet gateway, route table
- Security group (HTTP 80, HTTPS 443, SSH 22)
- Ubuntu EC2 instance (t3.micro)
- Nginx reverse proxy (port 80 → Node.js 3000)
- PM2 process manager (keeps app running)
- Node.js 24 + SQLite database
- Optional: Route 53 domain + Let's Encrypt SSL via Certbot

---

## Prerequisites

1. **AWS Account** with access keys configured
2. **Terraform installed** (https://developer.hashicorp.com/terraform/install)
3. **GitHub repository** with this code pushed
4. **Domain name** (optional, for custom domain + SSL)
5. **EC2 Key Pair** created in AWS Console (EC2 > Key Pairs)

---

## Step 1: Configure AWS CLI

```bash
aws configure
# Enter: Access Key ID, Secret Access Key, Default region (e.g. us-east-1), Output format (json)
```

Verify:
```bash
aws sts get-caller-identity
```

---

## Step 2: Create EC2 Key Pair

In AWS Console → EC2 → Key Pairs → Create key pair
- Name: `lumen-marketing-key` (or any name)
- Save the `.pem` file securely — you'll need it to SSH

---

## Step 3: Configure Terraform Variables

```bash
cd marketing/terraform
cp terraform.tfvars.example terraform.tfvars
```

Edit `terraform.tfvars` and fill in:

| Variable | What to put |
|----------|-------------|
| `key_name` | The key pair name you created in AWS |
| `git_repo` | `https://github.com/YOUR_USERNAME/marketing.git` |
| `git_branch` | `main` (or your branch) |
| `domain_name` | `mydomain.com` or `""` to skip |
| `admin_email` | Your email for SSL cert notifications |

Example:
```hcl
key_name      = "lumen-marketing-key"
git_repo      = "https://github.com/jayrm/marketing.git"
domain_name   = "mydomain.com"
admin_email   = "you@example.com"
```

---

## Step 4: Deploy

```bash
cd terraform

# Initialize Terraform (downloads providers)
terraform init

# Review the plan
terraform plan

# Apply (creates all resources)
terraform apply -auto-approve
```

This will take 3-5 minutes. When done, you'll see outputs like:

```
instance_public_ip = "54.123.45.67"
app_url_http       = "http://ec2-54-123-45-67.us-east-1.compute.amazonaws.com"
app_url_https      = "https://mydomain.com"
ssh_command        = "ssh -i lumen-marketing-key.pem ubuntu@54.123.45.67"
```

---

## Step 5: Access Your Site

- **Via EC2 public DNS:** `http://ec2-xx-xx-xx-xx.us-east-1.compute.amazonaws.com`
- **Via custom domain:** `https://mydomain.com` (if you provided one)
- **SSH:** `ssh -i your-key.pem ubuntu@<public-ip>`

---

## Step 6: If Using Custom Domain — Update Nameservers

Terraform creates a Route 53 Hosted Zone. You need to point your domain registrar to these nameservers:

```bash
terraform output -raw | grep -i nameserver
```

Or check in AWS Console → Route 53 → Hosted Zones → your domain → NS records.

Copy the 4 nameserver values and enter them at your domain registrar (GoDaddy, Namecheap, Cloudflare, etc.).

DNS propagation can take 5 minutes to 48 hours.

---

## Step 7: SSL Certificate

If you provided `domain_name`, the user_data script runs Certbot automatically. If DNS hasn't propagated yet, SSL may fail. You can re-run manually:

```bash
ssh -i your-key.pem ubuntu@<public-ip>
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

SSL auto-renewal is configured via cron.

---

## Step 8: Manage the App

SSH into the server:

```bash
ssh -i your-key.pem ubuntu@<public-ip>
```

Check app status:
```bash
pm2 status
systemctl status lumen-marketing
systemctl status nginx
```

View logs:
```bash
pm2 logs
sudo journalctl -u lumen-marketing -f
```

Restart after code changes:
```bash
cd /opt/lumen-marketing
git pull
npm install --production
pm2 restart lumen-marketing
```

---

## Step 9: Destroy (when done)

```bash
terraform destroy -auto-approve
```

This deletes the EC2 instance, VPC, security group, and Route 53 zone (if created). The Elastic IP is released automatically.

---

## File Structure in terraform/

```
terraform/
├── main.tf              # AWS resources (VPC, EC2, SG, Route 53)
├── variables.tf         # Input variables
├── terraform.tfvars.example  # Copy and fill this
├── userdata.sh.tpl      # Bootstrap script (runs on EC2 first boot)
└── DEPLOY.md            # This file
```

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `terraform apply` fails on key_name | Create the key pair in AWS Console first |
| Site doesn't load | Check Security Group allows port 80/443; check `systemctl status nginx` |
| SSL fails | DNS not propagated; wait and re-run certbot manually |
| App crashes | Check `pm2 logs` and `npm install --production` |
| Can't SSH | Verify key_name matches, security group allows port 22, IP is correct |

---

## Cost Estimate (us-east-1)

| Resource | Monthly Estimate |
|----------|-----------------|
| EC2 t3.micro | ~$8.50 |
| Route 53 Hosted Zone | $0.50/month |
| Route 53 queries | ~$0.40/million |
| Elastic IP (if attached) | ~$0.005/hour if unattached |
| Data transfer | First 100GB free, then $0.09/GB |

**Total: ~$10/month** for a small production site.
