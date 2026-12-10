FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY frontend ./frontend

EXPOSE 3000

CMD ["npm", "run", "dev", "--workspace=@chat-docs/frontend"]
