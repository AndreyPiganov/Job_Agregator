FROM node:24-bookworm AS base
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package*.json ./
RUN npm ci --omit=dev
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && printf 'Acquire::Retries "3";\n' > /etc/apt/apt.conf.d/80-retries \
    && npx playwright install --with-deps --only-shell chromium
COPY src ./src
USER node
EXPOSE 3080
CMD ["node", "src/server.js"]

FROM base AS development

FROM base AS production
ENV NODE_ENV=production
