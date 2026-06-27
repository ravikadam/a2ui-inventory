FROM node:20-alpine

# Install sqlite3 native build dependencies
RUN apk add --no-cache python3 make g++ 

WORKDIR /app

COPY package*.json ./

# Clean production installs
RUN npm ci --only=production

# Copy app files
COPY . .

# Expose server port
EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production

CMD ["node", "server.js"]
