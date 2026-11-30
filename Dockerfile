# agrum web app: build with Node, serve the static files with nginx.
# Coolify builds this on the VPS (HOSTING.md 5.9). The API address is baked in at build time,
# so set VITE_API_BASE_URL as a *build* variable and redeploy after changing it.

# --- build ---
FROM node:22-alpine AS build
WORKDIR /app

# pnpm-lock.yaml is the maintained lockfile (package-lock.json is stale)
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
ARG VITE_API_BASE_URL
RUN test -n "$VITE_API_BASE_URL" || (echo "VITE_API_BASE_URL build variable is not set" && exit 1)
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN pnpm run build

# --- serve ---
FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
