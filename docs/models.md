# Model setup · 模型配置

Start in **Demo** with sample responses. To analyze your own media, open the public Web app on the computer running the backend. Use localhost for both the app and backend. The public build includes no hosted service or credentials.

| Settings | My models | Separate video service |
| --- | --- | --- |
| ![Profile and AI settings](images/settings.png) | ![Base URL and write-only key](images/models.png) | ![Video credentials and input format](images/video-model.png) |

## Set up a provider

1. Open **Settings → AI models → My models**. Enter the complete Chat Completions API base URL, including any version path. Use HTTPS, or HTTP for a loopback service. Put credentials in **API key** only. The optional **App key** under Connection is for your Saveful server.
2. Enter the chat model ID and answer language. Chat also handles photo questions and may receive selected frames. Use a model that accepts inline images for these tasks.
3. Under **Video understanding**, choose a multimodal model. Leave the ID blank to reuse the chat model. For a different provider, turn on **Separate video service** and enter its URL, key and model ID. Changing an address requires a fresh key.
4. Choose **Frames** or **MP4**. Automatic lookup and video transcription are off by default. Audio transcription uses the chat service and requires a transcription model. Submitting voice questions can also send audio to that service.
5. **Test models** sends a text prompt and a synthetic blue image or clip. These two requests may incur charges. The test checks for responses without using your library or saving changes. It does not verify transcription, answer quality or structured JSON output.
6. **Save settings** applies your choices to new requests and jobs across all local libraries. Running jobs retain their initial configuration. Try a short video you own. Previously cached results can affect repeat tests.

Keys are written to **plain text** on the backend computer. Blank key fields keep saved keys for unchanged addresses. Saving **Demo** pauses model use and retains the saved configuration. **Remove saved keys** clears both credentials from local settings and selects Demo. It leaves environment variables and provider accounts intact.

## Optional environment setup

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

Mock mode only replaces AI calls. Media fetching, remote images and map actions can still use the network. Never bundle model tokens with the app. Do not route covered source material to Claude. Use a separate local data directory to evaluate a new provider. Existing cached results can affect repeat tests.

The UI writes overrides to `DATA_DIR/saveful-models.local.json` (normally under `backend/data`). These take precedence over environment defaults. Existing environment credentials stay in the environment when reused. Set both `VIDEO_BASE_URL` and `VIDEO_TOKEN` with `VIDEO_MODEL` to separate video analysis. To return to environment-only settings, stop the server, move the local settings file to a private location, then restart. Use a single backend worker.

## 中文速查

1. 在运行后端的电脑上，用 localhost 打开公开版。进入 **Settings → Account** 可以修改昵称或切换资料库。用户名仅用于选择资料库，没有密码保护。
2. 进入 **Settings → AI models → My models**。填写兼容 Chat Completions 的服务根地址（含所需版本路径）、API 密钥、对话模型和回答语言。远程服务须用 HTTPS，本机回环地址可以使用 HTTP。**Connection** 下的 **App key** 只用于连接 Saveful 后端。
3. 在 **Video understanding** 填写多模态模型名。留空时复用对话模型。需要单独的视频服务时，开启 **Separate video service**，填写视频服务地址、密钥和模型名。更换地址后须重新输入密钥。图片问答和部分选帧任务仍使用对话服务。
4. **Frames** 每段最多发送 12 张静帧，可能遗漏短暂动作和语音。**MP4** 发送带有原片声音的压缩片段，需要服务支持内嵌视频。需要自动转写时开启 **Transcribe saved videos**，填写转写模型名。转写和主动提交的语音问题走对话服务。自动查询地点默认关闭，手动查地图仍会联网。
5. **Test models** 用短提示和程序生成的蓝色画面测试两个模型，可能产生费用。测试不读取个人收藏，不验证语音转写、回答质量或结构化输出。点 **Save settings** 后，新请求和新开始的任务使用新配置。

所有资料库共用一套模型配置。密钥以明文保存在后端数据目录中的 `saveful-models.local.json`，界面仅显示是否已保存。地址不变时，密钥留空表示沿用原值。切回 **Demo** 会保留配置，点 **Remove saved keys** 并确认可清除本地设置中的密钥。此操作不会修改环境变量、撤销服务商密钥或中断正在处理的任务。

仍可用 [环境变量示例](../backend/.env.example) 配置后端。界面保存的选项优先。若要恢复环境变量配置，先停止服务，将本地设置文件移到安全位置后再启动。
