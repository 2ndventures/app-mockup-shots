# Builds the service for Railway.
# This base image already contains Chromium and everything it needs.
# Its version must match the "playwright" version in package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble

WORKDIR /app

# Install the libraries first so rebuilds are quick when only our code changes.
COPY package.json package-lock.json ./
RUN npm ci

# Turn the TypeScript into plain JavaScript, then drop the build-only libraries.
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
# Images are stored here. In Railway, attach a volume mounted at /data.
ENV DATA_DIR=/data

EXPOSE 3000
CMD ["node", "dist/index.js"]
