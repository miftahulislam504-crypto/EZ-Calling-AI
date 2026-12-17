# Dashboard image (static app plus API proxy). NOT YET BUILT: see api.Dockerfile.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY apps/dashboard ./apps/dashboard
COPY packages/contracts ./packages/contracts
RUN addgroup -S vap && adduser -S vap -G vap
USER vap
EXPOSE 3000
ENV DASHBOARD_HOST=0.0.0.0
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.DASHBOARD_PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/dashboard/server.mjs"]
