# Saveful

[简体中文](README.zh-CN.md) · [Watch the demo](https://jaysaly-cn.github.io/Saveful/) · [Quick start](#quick-start) · [Model setup](docs/models.md) · [License](LICENSE)

**Find the moment you saved a video for.** Saveful is a local-first video library. Save a link or upload a video, then search inside it, ask a question or turn several saves into a shopping list or travel plan.

[![Watch the 1:17 Saveful demo. A screenshot leads to the espresso quantity and the exact moment in the recipe.](docs/images/roadshow.jpg)](https://jaysaly-cn.github.io/Saveful/)

**[Watch all four stories](https://jaysaly-cn.github.io/Saveful/)** · 1 min 17 sec · Chinese on screen, English subtitles · [MP4](https://jaysaly-cn.github.io/Saveful/saveful.mp4)

| Jump to a story | What Saveful does |
| --- | --- |
| [0:00 · Tulips for Mom](https://jaysaly-cn.github.io/Saveful/#flowers) | Keeps the bouquet, shop and note together. The lock screen reminder is a **concept**. The preview simulates reminders while the app is open. |
| [0:20 · How much espresso?](https://jaysaly-cn.github.io/Saveful/#espresso) | Uses a screenshot to answer a question about a saved recipe. The answer points to **30 g at 0:08** in the tutorial. |
| [0:38 · A phone for Dad](https://jaysaly-cn.github.io/Saveful/#phones) | Compares three phones across two reviews. Jump back to the part about the screen and battery. |
| [0:58 · My first latte tulip](https://jaysaly-cn.github.io/Saveful/#latte) | With preference learning enabled, comparing two lattes brings an old latte art tutorial back into view. |

## Try the public preview

The film uses earlier builds and staged examples. [Run the local demo](#quick-start) to try these examples **without a model key**. For AI analysis of your own videos, [connect a compatible model](docs/models.md).

| Find a moment | Shop for two drinks | Compare cameras | Walk West Lake |
|:---:|:---:|:---:|:---:|
| ![Illustrated offline walkthrough](docs/images/example.png) | ![Ingredients with two items checked off](docs/images/recipe.png) | ![Three cameras identified in one video](docs/images/compare.png) | ![Offline West Lake route](docs/images/map.png) |

Web screenshots from the built-in walkthrough, fictional examples and [bundled map](THIRD_PARTY_NOTICES.md).

- **Find a detail.** Import links in bulk or save one video at a time. Title-only saves are marked. Once a video is analyzed, search its contents or ask about it with text, a photo, audio or a link. Follow references to the source when available.
- **Choose what to buy.** Compare two to six items, even from the same video. Check which creator supplied each detail, then save the parts you want to keep.
- **Pick up where you left off.** Check off ingredients, resume a guide or make a plan across videos. For trips, group stops by day, confirm ambiguous locations and try a shorter walking route.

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

Start the Expo app in another terminal from the repository root.

```sh
cd app
npm ci
npm run web -- --localhost
```

Open the local URL printed by Expo. Check [backend health](http://127.0.0.1:8000/api/health) if the library does not load.

### Try it in two minutes

1. Open **Settings → Account** and expand the profile. Enter `demo` in **Library** and tap **Sign in**. You can skip this if you skipped `python -m scripts.demo`.
2. Open **Two drinks for a summer picnic**. Check off tea and ice, switch to mint lemonade and tap **Shop**. Look for shared ingredients.
3. Open **Which travel camera fits a day bag? → Compare**. The picker suggests three distinct cameras. Compare their saved prices and weights.
4. Open the map icon in **Library** to explore the bundled West Lake walk. For a separate walkthrough, open **Save → Try an example**.

The demo command inserts fictional metadata once. It contains no playable originals. Mock mode uses fixtures, so it cannot evaluate real AI quality. Network access may still occur for links, remote covers and map services.

### Analyze your own videos

Open **Settings → AI models → My models** on the backend computer. Enter the API base URL, key and model IDs, then use **Test models** and **Save settings**. Video analysis can use its own service and key. No code edits or restart are needed. [See the setup screens and data handling details](docs/models.md).

Model settings apply to every library on this server. Keys entered in the UI are stored in a local **plain text** file. Only use a trusted computer.

## Running and extending Saveful

Saveful uses Expo, FastAPI and SQLite.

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
