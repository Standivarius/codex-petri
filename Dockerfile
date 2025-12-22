FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install -g pnpm@10.13.1 || true
RUN pnpm install
COPY src ./src
ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN pnpm build

FROM node:20-alpine
WORKDIR /app
RUN npm install -g pnpm@10.13.1 || true
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./package.json
ENV NODE_ENV=production
CMD ["node", "dist/server.js"]
