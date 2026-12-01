# Servidor de ficheros de Spotter (compatible con S3). Igual que la API: un paso compila TypeScript
# y el otro se queda solo con lo necesario para ejecutar. No tiene dependencias en ejecución.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    STORAGE_DATA_DIR=/data \
    STORAGE_PORT=9000
COPY package.json ./
COPY --from=build /app/build ./build
# La carpeta de datos es del usuario node, que es con el que corre el servidor
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 9000
USER node
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:9000/minio/health/live || exit 1
CMD ["node", "build/server.js"]
