# Installation

## Before you start

- OpenCode `2.6.7`, the supported target. Another release starts and `status` reports it as untested; only a missing required host API refuses, naming each missing API.
- Node.js 24, which OpenCode runs on.
- A Granola account that can sign in to Granola's MCP server.

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.0-beta.7
```

Install from a release tag. There is no `master` install: the tag carries the committed `dist/index.js`, `dist/plugin.js` and the
`v0.0.0-beta.7` contract.

## Sign in

One account is the MCP server `granola`:

```sh
opencode mcp auth granola
```

Open `/mcps`, choose `granola`, and sign in. In an app that has no `/mcps`, open its list of MCP servers in the settings
and sign in there. The plugin never asks for a password or an API key; OpenCode holds the OAuth
credential and Granola's server holds the session.

## Check it

`status` reports the plugin and every alias as `ready`, `needs_sign_in` or `error`. It takes no account.

`probe` names the signed-in credential of one alias and takes an optional `account`:

```json
{ "account": "default" }
```

With one account, `probe` may leave out `account`. See [Accounts](../accounts.md) for more than one.

## Next

- [Quick start](quickstart.md) reads the first meeting.
- [Configuration](../configuration.md) sets access and accounts.
- [Errors](../reference/errors.md) explains a refusal.
