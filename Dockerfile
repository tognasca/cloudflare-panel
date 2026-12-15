FROM node:22-alpine AS build
WORKDIR /app
ARG VITE_APP_ID
ARG VITE_OAUTH_PORTAL_URL
COPY . .
RUN corepack enable \
    && pnpm install --frozen-lockfile \
    && pnpm build \
    && rm -rf node_modules \
    && pnpm install --prod --offline --frozen-lockfile \
    && mkdir -p /runtime/drizzle \
    && mv package.json node_modules dist /runtime/ \
    && mv drizzle/postgres /runtime/drizzle/

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3001 HOST=0.0.0.0
COPY --from=build /runtime/ ./
EXPOSE 3001
CMD ["node", "dist/index.js"]
