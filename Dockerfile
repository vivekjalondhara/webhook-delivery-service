FROM node:22-alpine
WORKDIR /app

# shortcut: one image keeps dev dependencies (sequelize-cli, tsx) for the migrate step; use a multi-stage build for a slim production image.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

USER node
CMD ["node", "dist/server.js"]
