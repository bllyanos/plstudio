FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY public ./public
COPY server ./server
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 5173
ENV HOST=0.0.0.0 PORT=5173 PLSTUDIO_DB=/data/plstudio.db
CMD ["node", "server/index.js"]
