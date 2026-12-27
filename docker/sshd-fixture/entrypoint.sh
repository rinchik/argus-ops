#!/bin/sh
# Synthetic sshd fixture (09.0a). Runs only inside a
# disposable, internal Compose network. Never attach
# real keys, users, or host data.
set -eu
test -x /usr/sbin/sshd || { echo 'sshd fixture: openssh install failed' >&2; exit 1; }
adduser -D -u 10001 -s /bin/sh argus-probe
# A locked ('!') account disables publickey auth;
# '*' keeps password login impossible without that.
sed -i 's/^argus-probe:[^:]*:/argus-probe:*:/' /etc/shadow
mkdir -p /run/sshd /srv/synthetic /home/argus-probe/.ssh
ssh-keygen -A >/dev/null
cp /run/authorized_key /home/argus-probe/.ssh/authorized_keys
chown -R argus-probe:argus-probe /home/argus-probe/.ssh
chmod 700 /home/argus-probe/.ssh
chmod 600 /home/argus-probe/.ssh/authorized_keys
printf 'synthetic-healthy\n' > /srv/synthetic/health.txt
printf 'line 1\nline 2\nline 3\n' > /srv/synthetic/service.log
chmod 644 /srv/synthetic/health.txt /srv/synthetic/service.log
sed -i 's/^#*Port .*/Port 2222/' /etc/ssh/sshd_config
sed -i 's/^#*PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
printf 'PasswordAuthentication no\nPermitEmptyPasswords no\n' >> /etc/ssh/sshd_config
exec /usr/sbin/sshd -D -e -f /etc/ssh/sshd_config
