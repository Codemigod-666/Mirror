#!/usr/bin/env bash
# Prepares a fresh Ubuntu server. Run once as root from the repo folder; running it again is safe.
#   bash deploy/server-setup.sh <host-name>
set -euo pipefail
host="${1:?usage: server-setup.sh <host-name>}"
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
cd "$(dirname "$0")/.."

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q docker.io docker-compose-v2 docker-buildx git ufw unattended-upgrades cron openssl curl
systemctl enable --now docker cron unattended-upgrades

# Only SSH and the web are open. SSH is allowed before the firewall starts, so we cannot lock ourselves out.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# Keys only. Skipped when root has no key yet, because that would lock everyone out.
if [ -s /root/.ssh/authorized_keys ]; then
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/00-mirro.conf
  sshd -t && systemctl reload ssh
fi

# Spare memory for building on a 4 GB machine.
if [ ! -e /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Secrets are created here once and never leave the server.
if [ ! -e .env.prod ]; then
  umask 077
  sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 32)|" \
      -e "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^INTERNAL_SECRET=.*|INTERNAL_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^SITE_ADDRESS=.*|SITE_ADDRESS=$host|" .env.prod.example > .env.prod
fi

# 02:30 IST every day (21:00 UTC; the servers run on UTC)
echo "0 21 * * * root $PWD/deploy/backup.sh >> /var/log/mirro-backup.log 2>&1" > /etc/cron.d/mirro-backup
echo "Ready. Next: bash deploy/update.sh"
