FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN DATABASE_URL="mysql://banuat_app:build_only@127.0.0.1:3306/cooperativa_financiera" npx prisma generate

EXPOSE 3001

CMD ["npm", "run", "dev"]
