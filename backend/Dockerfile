FROM golang:1.23-alpine AS builder

WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /tubeplus-server ./cmd/server

FROM alpine:3.21
RUN apk add --no-cache ca-certificates ffmpeg
WORKDIR /app
COPY --from=builder /tubeplus-server /app/tubeplus-server
COPY migrations ./migrations

RUN mkdir -p /app/storage/originals /app/storage/hls /app/storage/thumbs
EXPOSE 8080
ENV PORT=8080
ENV MEDIA_STORAGE_DIR=/app/storage

CMD ["/app/tubeplus-server"]
