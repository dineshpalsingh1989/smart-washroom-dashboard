# Plug-and-play washroom box: MQTT broker :1883 + agents + dashboard :8080
FROM node:24-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev
COPY index.html ops.html ./
COPY js js
COPY assets assets
COPY server/*.js server/
ENV DATA_DIR=/data
VOLUME /data
EXPOSE 1883 8080
CMD ["node", "server/index.js"]
