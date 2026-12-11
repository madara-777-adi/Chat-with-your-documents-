FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci

ENV BACKEND_URL=http://backend:4000

COPY tsconfig.base.json ./
COPY frontend frontend
RUN npm run build --workspace @chat-with-your-documents/frontend

EXPOSE 3000

CMD ["npm", "run", "start", "--workspace", "@chat-with-your-documents/frontend"]
