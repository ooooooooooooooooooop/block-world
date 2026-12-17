FROM node:24-slim AS runtime

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends sqlite3 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o node -g node /var/lib/block-world/account /var/lib/block-world/city

COPY package.json ./
COPY server/ ./server/
COPY src/ ./src/
COPY cities/ ./cities/
COPY shared-assets/ ./shared-assets/

FROM runtime AS account-runtime
# Profile normalization imports the shared character module, which imports Three.js.
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund --package-lock=false \
    && npm cache clean --force
USER node
CMD ["node", "server/account/start-account.mjs"]

FROM runtime AS city-runtime
USER node
CMD ["node", "server/city/start-city.mjs"]
