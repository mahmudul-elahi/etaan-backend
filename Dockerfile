# ---- Build: install everything, generate the Prisma client, compile ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# prisma.config.ts reads DATABASE_URL; generating the client doesn't connect, so any URL does.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npm run build

# ---- Run ----
FROM node:24-bookworm-slim
# ffmpeg: video posters and compression (MEDIA_VIDEO_PROCESSING).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# node_modules keeps the Prisma CLI, which applies migrations on start.
# Owned by node: the Prisma CLI writes to its engines folder when it runs.
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node package.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
# Migrations run at every start: without this, Prisma downloads its engine for this image each time,
# and a server whose containers can't reach the internet never starts.
ENV CHECKPOINT_DISABLE=1
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build node_modules/.bin/prisma version > /dev/null \
  && ls node_modules/@prisma/engines/schema-engine-debian-openssl-3*
# The seeder is TypeScript and uses the app's code: `npx prisma db seed`.
COPY --chown=node:node --from=build /app/src ./src
USER node
EXPOSE 3000
# Apply pending migrations, then start. A failed migration stops the start, so the old container keeps serving.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/main.js"]
