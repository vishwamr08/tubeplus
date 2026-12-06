FROM mcr.microsoft.com/devcontainers/go:1-1.23-bookworm

RUN apt-get update && export DEBIAN_FRONTEND=noninteractive \
    && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*
