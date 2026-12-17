# Local shop test fixture — no dependencies, no build step.
FROM node:24-alpine

WORKDIR /app
COPY server.mjs ./

ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=5s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

USER node
CMD ["node", "server.mjs"]
