FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Optional TrueType fonts so PDFKit renders Unicode routes/locations cleanly in Linux containers
RUN apk add --no-cache ttf-dejavu

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
RUN mkdir -p /app/data/uploads

EXPOSE 4000
CMD ["node", "dist/server.js"]
