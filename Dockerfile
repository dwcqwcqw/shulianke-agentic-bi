FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node *.mjs report-interaction.js ./
COPY --chown=node:node data/ ./data/
COPY --chown=node:node public/ ./public/

ENV NODE_ENV=production DATA_STUDIO_PORT=8080 DATA_STUDIO_STATE=/var/lib/shulianke-bi
RUN mkdir -p "$DATA_STUDIO_STATE" && chown node:node "$DATA_STUDIO_STATE"
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
