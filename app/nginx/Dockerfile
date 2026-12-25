FROM nginx:1.31@sha256:de707b1306d43065f013aa76e07e2730dc380dd813e45cfd4d36a3cd54fc195d

# 'production' or 'preview'
ARG environment=production

RUN apt-get update -y
RUN apt-get install -y cron bash ssl-cert wget logrotate
RUN make-ssl-cert generate-default-snakeoil

VOLUME /certs

COPY nginx.conf /etc/nginx/nginx.conf
COPY sites-enabled/ /etc/nginx/sites-enabled/
COPY outage.conf /etc/nginx/outage.conf
COPY logrotate.conf /etc/logrotate.d/nginx

WORKDIR /scripts

ENV ACME_SH_VERSION=3.1.8

RUN wget https://github.com/acmesh-official/acme.sh/archive/${ACME_SH_VERSION}.tar.gz \
       && tar xf ${ACME_SH_VERSION}.tar.gz \
       && mv acme.sh-${ACME_SH_VERSION} /scripts/acme.sh

COPY scripts/ ./
COPY domains ./

# copy the proper environment file into the container
COPY .env.${environment} .env
# source it and use sed to substitute the variables in all config files
RUN sh -c ". /scripts/.env && \
       replace=\"s#{API_DOMAIN}#\${API_DOMAIN}#;s#{MEDIA_DOMAIN}#\${MEDIA_DOMAIN}#;s#{DB_DOMAIN}#\${DB_DOMAIN}#;s#{WEB_DOMAIN}#\${WEB_DOMAIN}#\" && \
       sed -i \$replace /scripts/domains /etc/nginx/sites-enabled/* /etc/nginx/outage.conf"

ARG version
ENV VERSION=$version

CMD [ "/bin/bash", "/scripts/run.sh" ]
