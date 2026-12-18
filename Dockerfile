FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache yt-dlp && mkdir /data && chown node:node /data
COPY --chown=node:node package.json start.js http.js service.js search.js ./
ENV HOST=0.0.0.0 PORT=8787 DRIVER_DATA=/data
USER node
EXPOSE 8787
CMD ["node", "start.js"]
