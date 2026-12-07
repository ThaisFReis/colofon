# Build context: the repository root (the keeper reads ../caatinga.artifacts.json).
#   docker build -f keeper/Dockerfile -t colofon-keeper .
#   docker run --env-file keeper/.env -v keeper-data:/app/keeper/data -p 8787:8787 colofon-keeper
FROM node:24-slim
WORKDIR /app
COPY caatinga.artifacts.json ./
COPY keeper/package.json keeper/package-lock.json ./keeper/
RUN cd keeper && npm ci --omit=dev
COPY keeper/src ./keeper/src
WORKDIR /app/keeper
ENV ARTIFACTS=/app/caatinga.artifacts.json DB_PATH=/app/keeper/data/keeper.db
EXPOSE 8787
RUN mkdir -p /app/keeper/data && chown -R node:node /app/keeper/data
USER node
CMD ["node", "--no-warnings", "src/main.ts"]
