FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY services ./services
COPY public ./public
COPY scripts ./scripts

RUN npm ci --omit=dev --workspaces --include-workspace-root

EXPOSE 3000

CMD ["npm", "run", "start", "--workspace=gateway"]
