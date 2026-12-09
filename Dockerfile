FROM node:24.22.3-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS dependencies
COPY package.json package-lock.json ./
COPY .husky/install.mjs ./.husky/
RUN npm ci

FROM dependencies AS build
COPY next.config.ts tsconfig.json postcss.config.mjs ./
COPY src ./src
RUN npm run build

FROM base AS ops
COPY package.json package-lock.json ./
COPY .husky/install.mjs ./.husky/
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY db/migrations ./db/migrations
COPY src/shared ./src/shared
COPY src/server ./src/server
COPY scripts/bootstrap-admin.ts ./scripts/bootstrap-admin.ts
COPY scripts/db-migrate.ts ./scripts/db-migrate.ts
USER node
CMD ["npm", "run", "db:migrate"]

FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
