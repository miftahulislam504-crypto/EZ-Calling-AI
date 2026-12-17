# API image. NOT YET BUILT: Docker was not available where this was written. Verify with:
#   docker build -f infrastructure/docker/api.Dockerfile -t vap-api .
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY apps/api ./apps/api
COPY packages ./packages
RUN addgroup -S vap && adduser -S vap -G vap && mkdir -p /app/data && chown -R vap:vap /app/data
USER vap
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/src/main.mjs"]
