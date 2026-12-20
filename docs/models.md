# Model setup · 模型配置

By default, with no token, the backend uses deterministic mock responses. The public build includes a configurable client. It does not include credentials or a hosted inference service.

1. Copy [backend/.env.example](../backend/.env.example) to `backend/.env`. Keep it local. Restart the backend after changes.
2. Set `MOCK_AI=0`, `GATEWAY_BASE_URL` (the full API base, including any version path), `LLM_TOKEN` and `CHAT_MODEL`. Choose a service compatible with Chat Completions and the inputs you need. There is no implicit provider URL.
3. Set `VIDEO_MODEL` to a compatible multimodal model. If omitted, the chat model is reused. For photos and frame analysis it must accept inline JPEG image parts. Responses must support the app's JSON prompts.
4. Select the media transport below. For optional transcription, set `ENABLE_TRANSCRIBE=1` and `TRANSCRIBE_MODEL` to a model accepting audio transcriptions at the same base URL. `TRANSCRIBE_LANGUAGE` is an optional fallback.
5. Check `GET /api/health` for `mock_ai: false`. This confirms configuration mode only. Try a short video you own and verify actual outputs, timestamps and cost.

| Setting | What leaves the device | Trade-off |
| --- | --- | --- |
| `VIDEO_INPUT=frames` | Up to 12 sampled JPEG images per clip, relative times and a prompt | Works with image-capable models. May miss quick cuts, fine details and speech. |
| `VIDEO_INPUT=video_url` | Compressed MP4 clip encoded as a data URL in a video part | Requires explicit provider support for this extension and suitable upload limits. |
| `ENABLE_TRANSCRIBE=1` | Audio windows when the pipeline requests a transcript | Adds processing, potential cost and a separate data transfer. |
| `SAVEFUL_AUTO_ROUTES=1` | Eligible public names, cities, coordinates and map areas | Enables automatic geocoding on eligible real analyses. Map queries can reveal travel plans. |

Mock mode only replaces AI calls. Media fetching, remote images and map actions can still use the network. Keep model tokens out of the mobile app. Do not route covered source material to Claude. Use a separate local data directory to evaluate a new provider. Existing cached results can affect repeat tests.

## 中文速查

将 `backend/.env.example` 复制为 `backend/.env` 并配置自己的兼容服务。填写完整 API 根路径、密钥、对话模型和多模态模型，切换至 `MOCK_AI=0` 后重启后端。公开版没有内置服务账号。

默认按片段最多采样 12 帧，可能错过短暂画面，也无法凭画面还原语音。支持内嵌 MP4 的服务可改用 `VIDEO_INPUT=video_url`。需要转写时，单独开启 `ENABLE_TRANSCRIBE` 并填写 `TRANSCRIBE_MODEL`。模型能力、接口格式、费用和数据留存取决于你的服务商。

使用示例配置时，自动查地点默认关闭。需要时将 `SAVEFUL_AUTO_ROUTES` 设为 `1`。手动查地图仍会联网。更多信息见[地图说明](../app/OFFLINE-MAPS.md)。
