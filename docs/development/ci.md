# CI

Every job runs on the organisation's `boxd-public` runner. The workflows call the plugin CI at `master`; the repository
check v2 and the release workflow pin the commit this repository reviewed, so every action comes from one reviewed set.

## `.github/workflows/ci.yml`

- **`plugin`** calls `reusable-plugin-ci.yml` at `master` with `opencode-version: "2.6.7"`. Its `check` job runs lint,
  the type check, the committed bundle check, the tests, `plugin-kit check` and `plugin-kit docs --check`; its `docs`
  job runs `mkdocs build --strict`; its `actionlint` job lints the workflows; its `install` job installs the pushed
  commit in OpenCode 2.6.7.
- **`pack`** runs `npm run test:pack`, which packs the tarball, installs it and starts it in OpenCode 2.6.7. The
  reusable `check` does not run it, so it stays a job of its own.
- **`docs`** builds the site with the pinned `docs/requirements.txt`, then proves the built site carries the OpenMono
  and Inter faces and asks no font host. The reusable `docs` job builds the site and proves its OpenMono faces; this
  local job adds the Inter face proof.
- **`repo-check`** calls `reusable-repository-check-v2.yml` pinned to commit `9574e8f84a89706c8837fd6efa4919635d5bcb3a` with `kind: plugin`, `scripts_ref`,
  the site asset check and the llms check enabled: the README's sections and managed header, the `AGENTS.md` baseline,
  CODEOWNERS, the docs' pins and the house style.
- **`ci`** needs `plugin`, `pack`, `docs` and `repo-check`. It is the required status check, and it fails unless all
  four passed.

A called workflow reports its checks with the caller's name first, so the caller is `plugin` and the required check is
the top-level `ci`. Naming the caller `ci` would report `ci / ci`, which is not the name the ruleset requires. The workflow runs on a pull request, a push to `master` and a merge queue.

A docs build that fails stops `ci`, so a broken link or a page missing from `nav` fails the pull request.

The workflow sets `NODE_EXTRA_CA_CERTS` to `/etc/ssl/certs/ca-certificates.crt`, so `actions/setup-node` and `npm ci`
in the `pack` job trust the certificate of the `boxd-public` runner's egress proxy. The called workflow sets its own.

## `.github/workflows/docs.yml`

The `build` job builds the site on `boxd-public` and proves it carries its OpenMono and Inter faces. The `deploy` job
runs only on a push to `master`, through `actions/deploy-pages` pinned by commit. A pull request builds the site in the
`docs` job of `ci.yml` and never deploys. A manual run from another branch builds the site and stops. The workflow sets
the same `NODE_EXTRA_CA_CERTS`, so `actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages`
trust the runner's proxy certificate.

## Locally

Run the same commands:

```sh
npm ci --ignore-scripts
npm run check
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

See [Testing and checks](testing.md) for what each check proves.
