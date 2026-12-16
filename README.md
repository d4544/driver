# Driver rooms

Run this folder as a single Node 24+ service, separate from InfinityFree. It has no npm dependencies. Use the included Dockerfile or run `node start.js`. The service expects an HTTPS reverse proxy. It listens on 127.0.0.1 port 8787 by default. On a managed container platform use `HOST=0.0.0.0` and the port assigned by the host. The Dockerfile already sets the host. Keep `DRIVER_ORIGIN=https://driver.page.gd` unless moving the website. The origin includes the scheme and no trailing slash.

Route `/driver-api` unchanged, with POST and OPTIONS allowed. GET `/health` returns a readiness response. Run one instance because room state is in memory. Restarts close rooms. Each active tab exchanges poses about eight times per second. Limit requests at your proxy, allowing for that traffic. This casual mode accepts client positions and has no cheat prevention. Do not expose Vite or CLIamp.

The service needs a writable directory for SQLite. Set `DRIVER_DATA` to persistent storage when using Node playlist storage. The container uses /data. The dedicated driver.page.gd build stores its playlists on the PHP site instead, so restarting this service does not affect those playlists.

Set the site's `driver-service` meta tag in index.html to the HTTPS base of this service, for example `<meta name="driver-service" content="https://rooms.example.org">`. Do not include /driver-api. The site can then create rooms and join them. No FTP, database or radio credentials go in the page.
