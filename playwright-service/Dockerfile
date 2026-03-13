FROM mcr.microsoft.com/playwright:v1.42.0-jammy

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm install

# Copy source
COPY src/ ./src/

# Create directories
RUN mkdir -p /app/logs /app/.sessions

# Install Playwright browsers
RUN npx playwright install chromium

ENV NODE_ENV=production

EXPOSE 3001

CMD ["node", "src/server.js"]
