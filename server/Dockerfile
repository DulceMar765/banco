FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl default-mysql-client \
  && mkdir -p /etc/mysql/conf.d \
  && printf "[client]\nssl-verify-server-cert=off\n" > /etc/mysql/conf.d/disable-ssl-verify.cnf \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN DATABASE_URL="mysql://banuat_app:build_only@127.0.0.1:3306/cooperativa_financiera" npx prisma generate

COPY . .
RUN npm run build

EXPOSE 3001

CMD ["sh", "-c", "npm run db:migrate && npm run dev"]
