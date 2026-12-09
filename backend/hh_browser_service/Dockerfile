FROM node:24-bookworm AS base
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package*.json ./
RUN npm ci --omit=dev && npx playwright install --with-deps chromium
COPY src ./src
USER node
EXPOSE 3080
CMD ["node", "src/server.js"]

FROM base AS development

FROM base AS production
ENV NODE_ENV=production
