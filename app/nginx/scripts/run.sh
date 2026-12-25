#!/bin/bash

/scripts/get-certs.sh --startup

# start cron to automatically renew certs every 2 hours
touch /var/log/get-certs.log
echo "47 */2 * * * root /scripts/get-certs.sh >> /var/log/get-certs.log 2>&1" > /etc/cron.d/get-certs
# the state file is kept with the logs because one inside the container is lost whenever it is recreated
echo "13 4 * * * root /usr/sbin/logrotate --state /var/log/nginx/logrotate.state /etc/logrotate.d/nginx >> /proc/1/fd/1 2>&1" > /etc/cron.d/logrotate-nginx
cron -f &
# get output here
tail -f /var/log/get-certs.log &

echo "Done initialization, starting nginx"

if [[ -n "$OUTAGE_REDIRECT_URL" ]]; then
  rm /etc/nginx/sites-enabled/*
  envsubst '${OUTAGE_REDIRECT_URL}' < "/etc/nginx/outage.conf" > "/etc/nginx/sites-enabled/outage.conf"
fi

exec nginx -g 'daemon off;'
