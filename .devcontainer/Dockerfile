FROM mcr.microsoft.com/devcontainers/base:bookworm

RUN apt-get update && export DEBIAN_FRONTEND=noninteractive \
    && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

ENV GOPATH="/go"
ENV PATH="/usr/local/go/bin:/go/bin:${PATH}"

RUN mkdir -p /go/bin /go/pkg /go/src \
    && chmod -R 0777 /go \
    && printf '%s\n' \
        'export GOPATH="${GOPATH:-/go}"' \
        'case ":$PATH:" in' \
        '  *:/usr/local/go/bin:*) ;;' \
        '  *) export PATH="/usr/local/go/bin:${GOPATH}/bin:$PATH" ;;' \
        'esac' \
        > /etc/profile.d/tubeplus-go.sh \
    && chmod 0644 /etc/profile.d/tubeplus-go.sh \
    && cat /etc/profile.d/tubeplus-go.sh >> /etc/bash.bashrc \
    && if [ -f /etc/zsh/zshrc ]; then cat /etc/profile.d/tubeplus-go.sh >> /etc/zsh/zshrc; fi
