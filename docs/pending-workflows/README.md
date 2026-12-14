# Pending workflow files

These two files belong in `.github/workflows/`:

- `playwright.yml` — replaces the existing `.github/workflows/playwright.yml`
  (shop-only default CI gate + `shop:test` step, from issue #5 / PR #16)
- `external-tests.yml` — new file
  (nightly/manual live-site suite: Sauce Demo + Automation Test Store)

They are parked here because the Muse GitHub App cannot push workflow
files: GitHub returns `403 Resource not accessible by integration` for
paths under `.github/workflows/`, even after granting and accepting the
Workflows permission — the app apparently does not request that permission,
so it cannot be granted at installation level. Feedback has been filed
with the Muse team asking for Workflows read/write permission.

## Move them into place (Josias, manually)

From a local clone on `main` (after this PR is merged, or from this branch):

```bash
git checkout main
git pull
mkdir -p .github/workflows
git mv docs/pending-workflows/playwright.yml .github/workflows/playwright.yml
git mv docs/pending-workflows/external-tests.yml .github/workflows/external-tests.yml
git rm docs/pending-workflows/README.md
git commit -m "ci: shop-only default gate + nightly external tests (#5)"
git push
```

Note: `playwright.yml` **replaces** the existing workflow of the same name;
`git mv` will overwrite it. Delete this `docs/pending-workflows/` folder
once the files are moved (the commands above remove its last file, so the
folder disappears).

After pushing, the default CI gate becomes shop-only/offline and the live
tests move to the nightly/manual external workflow.
