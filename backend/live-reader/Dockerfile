# Lecteur des commentaires d'un live TikTok (Vente en live de Zedeka), lancé dans Cloudflare Containers par le Worker
# zedeka-api (src/liveReader.ts). Un exemplaire par live, arrêté après quelques minutes sans demande.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.mjs ./
EXPOSE 8080
# Sans droits root.
USER node
CMD ["node", "server.mjs"]
