# Contexto de build: raiz do repositório (precisa de contracts/).
#   docker build -f software/backend/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /app/software/backend
COPY software/backend/package.json software/backend/package-lock.json ./
RUN npm ci
COPY contracts /app/contracts
COPY software/backend/tsconfig.json software/backend/tsconfig.build.json ./
COPY software/backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production CONTRACTS_DIR=/app/contracts FIRMWARE_DIR=/data/firmware
WORKDIR /app/software/backend
COPY --from=build /app/contracts /app/contracts
COPY --from=build /app/software/backend/node_modules ./node_modules
COPY --from=build /app/software/backend/dist ./dist
COPY software/backend/package.json ./
RUN mkdir -p /data/firmware && chown -R node:node /data
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
