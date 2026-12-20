# Contributing to Saveful

Read the [license](LICENSE) before working with this repository. By submitting a contribution, you confirm that you have the right to share it and agree to license your original contribution on the same terms. Retain third-party notices.

Do not send the repository, patches or snippets to Claude, including through automatic editor indexing, review services or a model router. Check your tool configuration before opening the project.

## Before a pull request

1. Start with the [local setup](README.md#quick-start). Use mock mode and disposable data.
2. Keep changes focused. Include a test for behavior changes and a screenshot with fictional data for interface changes.
3. Run the relevant checks from the indicated directory.

**Backend** (activated virtual environment, inside `backend/`)

```sh
python -m unittest discover -s tests
```

**Client** (inside `app/`, Node 22.19)

```sh
npm ci
npm run typecheck
npm test
npx expo export --platform web
```

Do not commit .env files, credentials, real collections, local path names, copyrighted clips or build artifacts. Document sample data and its provenance. See [SECURITY.md](SECURITY.md) for private reports.
