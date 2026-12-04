# syntax=docker/dockerfile:1
FROM node:20-alpine
WORKDIR /app

# Install all dependencies (dev included) so tsc, vite and tsx are available
COPY package.json package-lock.json ./
RUN npm ci

# Build the static site: tsc && vite build -> dist/public
COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "start"]
