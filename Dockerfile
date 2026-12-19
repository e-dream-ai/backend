FROM node:26-alpine

# Same version as packageManager in package.json
RUN npm install --global pnpm@12.25.1

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

ENV PORT=4000
EXPOSE 4000

CMD [ "pnpm", "run", "start" ]
