FROM golang:1.23-alpine AS builder

WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /tubeplus-server ./cmd/server

FROM alpine:3.21
RUN apk add --no-cache ca-certificates ffmpeg nodejs npm
WORKDIR /app
COPY --from=builder /tubeplus-server /app/tubeplus-server
COPY migrations ./migrations
COPY innertube/package.json innertube/package-lock.json* innertube/server.mjs ./innertube/
RUN cd innertube && npm install --omit=dev --no-audit --no-fund && rm -rf /root/.npm

RUN mkdir -p /app/storage/originals /app/storage/hls /app/storage/thumbs
EXPOSE 8080
ENV PORT=8080
ENV MEDIA_STORAGE_DIR=/app/storage

CMD ["/app/tubeplus-server"]
