FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --chown=node:node gateway/server.mjs ./server.mjs
USER node
EXPOSE 8080
CMD ["node", "/app/server.mjs"]
