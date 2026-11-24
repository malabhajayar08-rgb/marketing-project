#!/bin/bash
set -e

# ------------------------------------------------------------
# Variables injected by Terraform templatefile()
# ------------------------------------------------------------
PROJECT_NAME="${project_name}"
APP_PORT="${app_port}"
GIT_REPO="${git_repo}"
GIT_BRANCH="${git_branch}"
DOMAIN_NAME="${domain_name}"
ADMIN_EMAIL="${admin_email}"
APP_DIR="/opt/${PROJECT_NAME}"

# ------------------------------------------------------------
# 1. System update & essential packages
# ------------------------------------------------------------
apt-get update -y
apt-get install -y curl wget git nginx certbot python3-certbot-nginx build-essential

# ------------------------------------------------------------
# 2. Install Node.js 24
# ------------------------------------------------------------
if ! command -v node &> /dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

# ------------------------------------------------------------
# 3. Install PM2 globally
# ------------------------------------------------------------
npm install -g pm2

# ------------------------------------------------------------
# 4. Clone application from GitHub
# ------------------------------------------------------------
if [ -d "${APP_DIR}" ]; then
  cd "${APP_DIR}"
  git pull origin "${GIT_BRANCH}" || true
else
  git clone -b "${GIT_BRANCH}" "${GIT_REPO}" "${APP_DIR}"
fi

cd "${APP_DIR}"
npm install --production

# ------------------------------------------------------------
# 5. Create systemd service for the Node app
# ------------------------------------------------------------
cat > /etc/systemd/system/${PROJECT_NAME}.service <<EOF
[Unit]
Description=${PROJECT_NAME} Node.js App
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=${APP_DIR}
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
Environment=PORT=${APP_PORT}
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable ${PROJECT_NAME}
systemctl start ${PROJECT_NAME}

# ------------------------------------------------------------
# 6. Configure Nginx reverse proxy (port 80 -> ${APP_PORT})
# ------------------------------------------------------------
cat > /etc/nginx/sites-available/${PROJECT_NAME} <<EOF
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF

ln -sf /etc/nginx/sites-available/${PROJECT_NAME} /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

# ------------------------------------------------------------
# 7. SSL with Certbot (only if domain provided)
# ------------------------------------------------------------
if [ -n "${DOMAIN_NAME}" ] && [ "${DOMAIN_NAME}" != "" ]; then
  # Wait briefly for DNS to propagate if domain was just created
  sleep 10

  certbot --nginx \
    -d "${DOMAIN_NAME}" \
    -d "www.${DOMAIN_NAME}" \
    --email "${ADMIN_EMAIL}" \
    --agree-tos \
    --no-eff-email \
    --redirect \
    || echo "Certbot failed - DNS may not be propagated yet. Run: certbot --nginx -d ${DOMAIN_NAME}"

  # Setup auto-renewal cron
  (crontab -l 2>/dev/null; echo "0 3 * * * /usr/bin/certbot renew --quiet --nginx") | crontab -
fi

# ------------------------------------------------------------
# 8. Done
# ------------------------------------------------------------
echo "Deployment complete. App running on port ${APP_PORT}"
echo "Nginx proxying port 80 -> ${APP_PORT}"
if [ -n "${DOMAIN_NAME}" ]; then
  echo "SSL configured for ${DOMAIN_NAME}"
fi
