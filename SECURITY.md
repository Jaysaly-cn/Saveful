# Security and data handling

Saveful is a local demonstration and development project. It has no supported public server deployment. Run the API on loopback and the Expo dev server in localhost mode.

## Trust boundaries

- A username or account ID selects a library. It does not prove identity. The optional shared APP_KEY does not give per-user access control. Do not expose the API, Metro proxy or media directory to untrusted people or websites. Use a dedicated browser profile for testing and stop the servers afterward.
- AI settings are server-wide. Manage them from a loopback browser on the machine running the backend. Locally running software and other local web apps are part of this trust boundary. Do not forward the settings endpoints or expose the backend through a tunnel.
- Keys entered in the UI are stored as **plain text** in `DATA_DIR/saveful-models.local.json`. Limit access to this directory and exclude it from sharing and backups. The settings API returns key presence only. Removing keys in the UI does not revoke them at the provider, edit the environment or interrupt running jobs.
- SQLite, search indexes, downloaded frames, transcripts and derived data may be retained under `backend/data` or DATA_DIR. Processing uses temporary media. Check for leftovers after interruptions. Device storage can contain preferences, drafts, offline maps and account settings.
- Network access can involve video platforms, image hosts, model providers and map services. Audio, images, prompts, source excerpts or compressed video may leave the machine depending on configuration. Use data you are authorized to process. See [model setup](docs/models.md).
- Check sources before relying on generated results. Map output is a planning aid without live traffic, closure or accessibility checks. Nearby is a simulation. Community and membership screens are demonstrations.
- Keep environment files, personal media, database exports, tokens and private links out of issues, pull requests, logs and screenshots.

## Reporting

Use the repository's private **Security → Report a vulnerability** option if available. If that option is unavailable, request a private contact channel from the maintainer without publishing details. Do not post credentials, personal data or exploit instructions in public issues.
