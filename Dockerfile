FROM node:24-alpine AS web
WORKDIR /build/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
COPY apps/api/src/admin-i18n.js apps/api/src/form-controls.css /build/apps/api/src/
RUN npm run build

FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache ca-certificates clamav cmd:freshclam \
    && command -v clamscan && command -v freshclam \
    && mkdir -p /app/data /var/lib/clamav /etc/clamav \
    && chown node:node /app/data /var/lib/clamav \
    && printf '%s\n' 'DatabaseOwner node' 'DatabaseDirectory /var/lib/clamav' \
       'DatabaseMirror database.clamav.net' 'Checks 12' > /etc/clamav/freshclam.conf
COPY package.json project-versions.json ./
COPY apps/api/src/ ./apps/api/src/
COPY apps/launcher/src/layout.js apps/launcher/src/version.js ./apps/launcher/src/
COPY apps/updater/src/ ./apps/updater/src/
COPY docs/USER*.md ./docs/
COPY --from=web /build/apps/web/dist/ ./apps/web/dist/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/app/data CLAMSCAN_PATH=/usr/bin/clamscan
EXPOSE 8080
USER node
# Bootstrap an empty signature volume before accepting uploads; refresh it twice daily.
CMD ["sh", "-ec", "if [ ! -s /var/lib/clamav/main.cvd ] && [ ! -s /var/lib/clamav/main.cld ]; then freshclam; fi; freshclam -d; exec node apps/api/src/server.js"]
