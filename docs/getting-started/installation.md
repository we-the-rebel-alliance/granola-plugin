# Installation

## Before you start

- OpenCode `>=2.5.1 <2.7.0`. The plugin is tested on 2.6.4; another release is refused with `HOST_UNTESTED`.
- Node.js 24, which OpenCode runs on.
- A Granola account that can sign in to Granola's MCP server.

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.11
```

Install from a release tag. There is no `master` install: the tag carries the committed `dist/index.js` and the
`v0.0.0-beta` contract.

## Sign in

One account is the MCP server `granola`:

```sh
opencode mcp auth granola
```

`/connect` lists the same server. The plugin never asks for a password or an API key; OpenCode holds the OAuth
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
