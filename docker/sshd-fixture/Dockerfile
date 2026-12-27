# Synthetic sshd fixture image (09.0a). Package
# installation happens at build time; the running
# container joins only an internal network.
FROM alpine:3.20
RUN apk add --no-cache openssh
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]
