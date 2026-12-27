# Getting started

## Docker (stdio)

The image runs the server over stdio by default, so any MCP client can start it like a local binary. Use a release tag from the [releases page](https://github.com/GeiserX/Archive-TG-MCP/releases), never `latest`:

```sh
docker run -i --rm \
  -e TELEGRAM_ARCHIVE_URL=http://host.docker.internal:8000 \
  -e TELEGRAM_ARCHIVE_USER=your-username -e TELEGRAM_ARCHIVE_PASS=your-password \
  drumsergio/telegram-archive-mcp:vX.Y.Z
```

The address above is for Docker Desktop. On a Linux host, use one of the two ways below.

### Reach the viewer from the container

Inside the container, `localhost` is the container itself. The right address depends on where Docker runs:

- **Docker Desktop (macOS, Windows):** `http://host.docker.internal:8000`.
- **Linux, host network:** add `--network host` and use `http://127.0.0.1:8000`.
- **Linux, the viewer's network:** add `--network <project>_telegram-network` and use `http://telegram-viewer:8000`.

The Archive-TG Compose file publishes the viewer on `127.0.0.1` only. On Linux, a container on another network cannot reach that address, so `host.docker.internal` and the host's LAN address do not work.

`<project>` is the Compose project name, which is the name of the Archive-TG folder by default. `docker network ls` shows the full name. For example:

```sh
docker run -i --rm --network archive-tg_telegram-network \
  -e TELEGRAM_ARCHIVE_URL=http://telegram-viewer:8000 \
  -e TELEGRAM_ARCHIVE_USER=your-username -e TELEGRAM_ARCHIVE_PASS=your-password \
  drumsergio/telegram-archive-mcp:vX.Y.Z
```

## Docker Compose (HTTP)

To run it next to the viewer as a long-running HTTP server, switch the transport to HTTP and set a token. Inside the container it listens on `0.0.0.0:8080`, and it refuses to start on that address without `MCP_AUTH_TOKEN`:

```yaml
services:
  archive-tg-mcp:
    image: drumsergio/telegram-archive-mcp:vX.Y.Z
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      - TRANSPORT=http
      - MCP_AUTH_TOKEN=a-long-random-token   # clients send it as "Authorization: Bearer ..."
      - TELEGRAM_ARCHIVE_URL=http://telegram-viewer:8000   # the Archive-TG viewer, on the same Docker network
      - TELEGRAM_ARCHIVE_USER=your-username
      - TELEGRAM_ARCHIVE_PASS=your-password
      - READ_ONLY=1   # optional: hide refresh_stats
    networks:
      - telegram-network

networks:
  telegram-network:
    external: true
    name: archive-tg_telegram-network   # <project>_telegram-network; see "docker network ls"
```

If you add the service to the Archive-TG Compose file itself, leave out the last four lines: that file already defines `telegram-network`.

The container runs as an unprivileged user (uid 65532). The image holds the binary and the CA certificates only, with no shell, so `docker exec` has nothing to run in it. Images before the 2026-07-28 upgrade started HTTP on the container's loopback, which no port mapping can reach; with those, set `LISTEN_ADDR=0.0.0.0:8080` as well.

## npm (stdio transport)

```sh
npx archive-tg-mcp
```

Or install globally:

```sh
npm install -g archive-tg-mcp
archive-tg-mcp
```

If the old `telegram-archive-mcp` package is installed globally, run `npm uninstall -g telegram-archive-mcp` first. Both packages contain the `telegram-archive-mcp` command, and npm refuses to replace it.

npm 12 skips install scripts unless you allow them. To download the binary during the install, name the package:

```sh
npm install -g --allow-scripts=archive-tg-mcp archive-tg-mcp
```

The package downloads the pre-built binary for your platform from GitHub Releases. It checks the SHA-256 against the `checksums.txt` inside the npm package, and runs the binary with stdio transport. The download happens during the install. If the install script did not run (npm 12, pnpm and Bun skip it by default) or the download failed, it happens on first start.

If you cannot write to the package folder, for example because root installed it, the first start puts the binary in your own cache folder: `$XDG_CACHE_HOME/archive-tg-mcp/`, or `~/.cache/archive-tg-mcp/`.

### npm tips

- **Slow connection:** a client can give up before the first download ends. Run `npm install -g` once in a terminal, as shown above, and use `archive-tg-mcp` as the command.
- **No internet:** once the package is installed locally or cached by npm and its binary has been downloaded, `npx --offline -y archive-tg-mcp` starts without contacting the npm registry.
- **Behind a proxy:** on Node 24.5.0 or newer (22.21.0 or newer on the 22 line), set `NODE_USE_ENV_PROXY=1` next to `HTTPS_PROXY`, so that the download uses the proxy. On Node 24.0 to 24.4 the download does not use the proxy, so upgrade Node or use Docker.

## Release binary

You need neither Node nor Docker for this. Download the archive for your system and `checksums.txt` from the [releases page](https://github.com/GeiserX/Archive-TG-MCP/releases), into one folder. Then check the archive and unpack it. For version X.Y.Z on an Apple silicon Mac:

```sh
shasum -a 256 -c --ignore-missing checksums.txt
tar -xzf telegram-archive-mcp_X.Y.Z_darwin_arm64.tar.gz
```

The first command must print `OK` next to the archive's name. The Windows archives are `.zip` files. There, compare the output of `Get-FileHash <file>` in PowerShell with the line in `checksums.txt`.

The checksum shows that the download is complete. To check also that this repository's release workflow built the archive, use the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify telegram-archive-mcp_X.Y.Z_darwin_arm64.tar.gz --repo GeiserX/Archive-TG-MCP
```

The binary starts an HTTP server by default, so a client that starts it needs `TRANSPORT=stdio`:

```json
{
  "mcpServers": {
    "telegram-archive": {
      "command": "/full/path/to/telegram-archive-mcp",
      "env": {
        "TRANSPORT": "stdio",
        "TELEGRAM_ARCHIVE_URL": "http://localhost:8000",
        "TELEGRAM_ARCHIVE_USER": "admin",
        "TELEGRAM_ARCHIVE_PASS": "your-viewer-password"
      }
    }
  }
}
```

## Local build

```sh
git clone https://github.com/GeiserX/Archive-TG-MCP
cd Archive-TG-MCP

# (optional) create .env from the sample
cp .env.example .env && $EDITOR .env

cargo run --release
```

[rustup](https://rustup.rs) installs the pinned Rust version by itself. The build also needs a C compiler. To build the Docker image instead, run `docker build -t archive-tg-mcp .`.

See [Configuration](configuration.md) for the environment variables.
