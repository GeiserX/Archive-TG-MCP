# telegram-archive-mcp is now archive-tg-mcp

This package has a new name: [archive-tg-mcp](https://www.npmjs.com/package/archive-tg-mcp). It is an MCP server that searches and reads the Telegram history kept by [Archive-TG](https://github.com/GeiserX/Archive-TG).

This last version of `telegram-archive-mcp` only starts `archive-tg-mcp`, so your current setup keeps working. New versions come out under the new name.

## Move to the new name

- **Your client uses `npx`:** change the package argument from `telegram-archive-mcp` to `archive-tg-mcp`. The environment variables stay the same.
- **You installed it globally:** remove the old package first, because both contain the `telegram-archive-mcp` command.

```sh
npm uninstall -g telegram-archive-mcp
npm install -g archive-tg-mcp
```

## Links

- [Documentation](https://geiserx.github.io/Archive-TG-MCP/)
- [Source code](https://github.com/GeiserX/Archive-TG-MCP)

## License

[GPL-3.0-or-later](https://github.com/GeiserX/Archive-TG-MCP/blob/main/LICENSE)
