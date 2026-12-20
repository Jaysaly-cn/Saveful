# Saveful

**Find the moment you saved a video for.**

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Model setup](docs/models.md) · [License](LICENSE)

You saved a recipe on Tuesday. By Saturday, you remember the peaches but not the creator, the title or the second drink. Search your library for *peach*, open the recipe, and check off what you have. The shopping list can include the other drink, too.

Saveful is a local-first video library built with Expo, FastAPI and SQLite. It separates the original video from the individual things you want to use again.

| Find a moment | Prep a recipe | Compare items | Take a walk |
|:---:|:---:|:---:|:---:|
| ![Illustrated offline walkthrough](docs/images/example.png) | ![Ingredients with two items checked off](docs/images/recipe.png) | ![Three cameras identified in one video](docs/images/compare.png) | ![Offline West Lake route](docs/images/map.png) |

Screens captured from the Web build using the offline tutorial, fictional examples and the bundled Hangzhou map. [Map credits](THIRD_PARTY_NOTICES.md).

## What you can do

- **Save and search.** Import a link, upload a file or bring in a list of links. A title-only save remains distinct from a video with searchable moments.
- **Ask with context.** Ask about your library or a chosen source. Attach a photo, audio, link or video. Follow available references back to the relevant time.
- **Compare subjects.** Select two to six items, including several from one video. Review combined mentions, differences between creators and sources for individual fields.
- **Use a save.** Follow a guide, combine shopping lists, keep visual references or build a plan across videos. Trips can group stops by day, flag ambiguous places and try a shorter walk.
- **Come back later.** Resume a guide or plan, save an entry, or opt into preference suggestions. Nearby reminders are a foreground simulation.

## Quick start

Use Python 3.12 and Node.js 22.19 or a compatible newer 22.x release. Start with an empty library or run the optional demo command below. **No model key is required for mock mode.**

```sh
git clone https://github.com/Jaysaly-cn/Saveful.git
cd Saveful/backend
python -m venv .venv
```

Activate the environment with `source .venv/bin/activate` on macOS/Linux or `.\.venv\Scripts\Activate.ps1` in PowerShell. Run the following commands in the same terminal.

```sh
python -m pip install -r requirements.txt
python -m scripts.demo
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In another terminal, from the repository root:

```sh
cd app
npm ci
npm run web -- --localhost
```

Open the local URL printed by Expo. Check [backend health](http://127.0.0.1:8000/api/health) if the library does not load.

### Try it in two minutes

1. Go to **Settings → Account**. Enter `demo` and tap **Sign in**. You can skip this if you skipped `python -m scripts.demo`.
2. Open **Two drinks for a summer picnic**. Check off tea and ice, switch to mint lemonade and tap **Shop**. Look for shared ingredients.
3. Open **Which travel camera fits a day bag? → Compare**. The picker suggests three distinct cameras. Compare their saved prices and weights.
4. Open the map icon in **Library** to explore the bundled West Lake walk. For a separate walkthrough, open **Save → Try an example**.

The demo command inserts fictional metadata once. It contains no playable originals. Mock mode uses fixtures, so it cannot evaluate real AI quality. For real inference, configure your own compatible endpoint using [the model guide](docs/models.md). Network access may still occur for links, remote covers and map services.

## Running and extending Saveful

| Directory | Responsibility |
| --- | --- |
| [app/src/app](app/src/app) | Expo Router screens for Library, Save, Ask, Plan and settings |
| [app/src/components](app/src/components) | Comparison, guides, shopping lists, travel and source viewers |
| [backend/app/pipeline](backend/app/pipeline) | Media ingestion, FFmpeg, analysis, frame selection and indexing |
| [backend/app/ai](backend/app/ai) | Model adapter, prompts, structured outputs and mock responses |
| [backend/tests](backend/tests) · [app/tests](app/tests) | Backend and client regression tests |

See [contributing](CONTRIBUTING.md) for checks and [offline maps](app/OFFLINE-MAPS.md) for downloads and providers. The downloadable Web map shell requires a production export served with the service worker. Expo development mode alone does not provide an offline Web app.

## Before using personal media

Run locally. The demo uses account IDs without password authentication. Do not expose this server to the internet or use it as a shared service for sensitive data. The backend retains metadata, selected frames, transcripts when available, and library state. Some progress and preferences stay on the device. Read [security and data handling](SECURITY.md) first. Only process material you have permission to use.

## License

[Saveful Source-Available License 1.0](LICENSE) permits eligible **noncommercial** use with attribution and change notices when sharing. It excludes Anthropic and parties acting on its behalf. **Do not send code, snippets, diffs or other covered material to Claude services**, including through third-party integrations.

This custom license is not a Creative Commons or OSI-approved license. Third-party materials retain their [own terms](THIRD_PARTY_NOTICES.md).
