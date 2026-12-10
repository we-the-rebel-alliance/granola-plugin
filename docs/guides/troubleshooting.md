# Troubleshooting

Every failure reads `CODE: What happened. Next step: What to do.` Start with `status` when the plugin does not behave;
it reports every alias as `ready`, `needs_sign_in` or `error` and never reads a meeting. The complete code list is in
[Errors](../reference/errors.md).

## No Granola tools, or `NEEDS_SIGN_IN`

Sign in to that account's server: `/connect` and choose it, or run `opencode mcp auth granola` for the default account
and `opencode mcp auth granola-<alias>` for another.

## `ACCOUNT_REQUIRED`

The plugin serves several aliases and the call names none. Pass `account`, one of the aliases `status` lists.
`ACCOUNT_UNKNOWN` means the alias is not configured; `status` has the real list.

## `CURSOR_INVALID` or `CURSOR_EXPIRED`

A cursor belongs to one account and source. Read again without it, or pass the cursor with the account that issued it.
`CURSOR_EXPIRED` means Granola no longer keeps the history the cursor names; read again without it.

## `RATE_LIMITED` or `UNAVAILABLE`

`RATE_LIMITED` means Granola asked the plugin to slow down: wait a minute, then retry with fewer, narrower calls.
`UNAVAILABLE` means Granola could not be reached, or the plugin could not read the answer as a whole. Retry once, then
call `status`.

## An export fails

- `INPUT_INVALID` names the field to fix. `meeting_ids` takes 1 to 20 IDs, `content` is `notes`, `transcript` or
  `both`, and `path` is relative to the export folder.
- A file already exists at the path. Pass `overwrite: true` only after the person agrees, or choose another path.
- The path leaves the export folder, goes through a link or names something that is not a regular file or folder.
  Choose a plain path inside the folder.
- `TOO_LARGE` means the export would pass the export's 8 MB limit. Export fewer meetings or less content.

## `HOST_UNTESTED`

OpenCode is outside the plugin's `>=2.4.1 <2.5.0` range. Install 2.4.5. `allowUntestedHost` exists for one migration
and should stay `false`.

## `PERMISSION_DENIED`

The person's own rules refused the call. Change the rule or the `access` level; the plugin never routes around it. See
[Access](../reference/access.md).

## The docs site does not build

Run the commands CI runs:

```sh
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

`--strict` turns every warning into an error, so a broken link or a `nav` entry that names a page the documentation
files do not hold fails the build.
