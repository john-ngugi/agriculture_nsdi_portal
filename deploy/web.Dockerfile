# Agric CoP web app: built with Vite, served by nginx, which also forwards /api to the API container.
FROM docker.io/library/node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig*.json vite.config.ts ./
COPY public ./public
COPY src ./src
# OGC service addresses are built into the app (deploy/.env)
ARG VITE_OGC_BASE_URL=
ARG VITE_OGC_API_URL=
ENV VITE_OGC_BASE_URL=${VITE_OGC_BASE_URL} VITE_OGC_API_URL=${VITE_OGC_API_URL}
RUN npm run build

FROM docker.io/library/nginx:1.27-alpine
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/dist /usr/share/nginx/html
