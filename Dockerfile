FROM node:20-alpine
WORKDIR /app

COPY package.json tsconfig.json ./
RUN npm install -g pnpm@10.13.1 || true
RUN pnpm install

COPY src ./src

ENV NODE_ENV=production
ENV PORT=3000

CMD ["pnpm", "dev"]
