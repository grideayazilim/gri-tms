FROM mcr.microsoft.com/playwright:v1.58.2-jammy


WORKDIR /app


COPY package.json package-lock.json ./
RUN npm ci

# Playwright imajında Chrome yok; bu yüzden bot kırpılmış headless Chromium'a düşüyordu.
# Chrome'un arm64 sürümü olmadığından o mimaride bu adım atlanır.
RUN if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
      npx playwright install --with-deps chrome; \
    else \
      echo "Chrome atlandı: $(dpkg --print-architecture) mimarisinde Chrome yok"; \
    fi


COPY . .


# progress.json'ın yazıldığı kalıcı dizin (compose'da volume olarak mount edilir)
RUN mkdir -p /app/data
ENV PROGRESS_DIR=/app/data

# Change ownership to the built-in pwuser
RUN chown -R pwuser:pwuser /app


# Switch to the built-in non-root user pwuser
USER pwuser


EXPOSE 3001
CMD ["npm", "start"]
