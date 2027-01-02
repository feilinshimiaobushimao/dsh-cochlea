# 跨版本兼容性与复现

[返回使用说明](../README.md) · [参数参考](reference.md)

## 兼容策略

`package.json` 保留 `dsh >=0.2.2-rc.1` 的最低目标，未写死本机版本和版本上限。实际启用依据宿主提供的服务和接口。Node.js 版本同时满足插件及对应 DSH 版本要求。本文记录一次 Windows x64 验证的边界，未来尚未发布的版本仍须回归测试。

| 接口 | 适配行为 |
| --- | --- |
| 插件和工具 | 用 `dsh.bundle.patch` 插入 Cordis 插件。只将 `tools` 列为必需服务，注册 `cochlea_listen`，没有宿主内部目录依赖 |
| 可选服务 | 经 `ctx.get` 或属性读取。`commands` 缺失或无法注册时保留核心工具。`speechToText` 可用时添加独立听写提供方，不选为默认值 |
| 附件 | 读取用户会话附件，或显式读取收件目录。图片保存兼容 `saveImages` 和 `saveImage` |
| 模型路由 | 按 `requestHeader().config`、`requestContext()` 和 `agent.options` 获取路由信息。宿主明确声明图像输入且可存图时才自动发送图片 |
| Native 与 PTC | 旧版音乐图保留原输出形状。混合结果将图片独立嵌入 `visual`，避免 PTC 展开图片时丢掉语义文字 |
| 图形面板 | 通过 `dsh.client` 和 `conversation.input.right` 注册按钮。按能力检测 Web 路由、所有者会话和两种认证服务标识。缺少接口时，文件聆听工具独立工作，有命令服务时可用 `/cochlea --panel` |
| 卸载 | 通过宿主生命周期撤销注册、停止共听及进行中的本地任务。重启后不自动恢复授权 |

## 宿主组件矩阵

使用各版本的真实 `dsh-tools`、原生工具执行器或注册器、附件服务与可用的命令服务，在独立 Cordis 上下文运行 [host-smoke.mjs](../test/host-smoke.mjs)。测试注册、附件、无字听感图、纯文字符号、带文字的语义模式、无权重提示、参数范围、面板启停和卸载。LLM 路由元数据由测试提供。

| DSH 组件版本 | 核心工具 | 含命令服务 |
| --- | ---: | ---: |
| 0.2.2-rc.1 至 rc.5 | 5/5 | 5/5 |
| 0.2.3-alpha.1 至 alpha.4 | 4/4 | 3/4 |
| 0.3.0-alpha.1，0.3.0-rc.1 至 rc.5 | 6/6 | 6/6 |
| 0.4.0-alpha.1 至 alpha.3，0.4.0-rc.1 至 rc.2 | 5/5 | 5/5 |
| 0.4.1-alpha.1 至 alpha.2 | 2/2 | 2/2 |
| 默认依赖合计 | **22/22** | **21/22** |

**0.2.3-alpha.1** 的 `dsh-typert-protocol` 访问 `Context.root`。其默认声明的 Cordis `~4.1.0` 解析到 `4.1.0` 时缺少这个接口，命令服务在耳蜗加载前报错。另建同版本的核心环境，工具测试通过。在第三个隔离环境里，保持 DSH 组件版本不变，仅用 `overrides` 将 Cordis 设为 `4.2.1`，带命令服务的组件测试也通过。该组合超出旧版声明范围，未计入上表的默认通过数。插件不会修改宿主依赖。

## 安装和模型通道

升级回归使用独立配置，先添加 2.0.0 再添加 2.1.0。宿主实际执行插件安装与对话工具调用。本机回环测试服务发出工具请求，检查 DSH 下一次请求里是否有 PNG 或符号、语义文字，是否夹带原音频。分别覆盖 Native 和 PTC、两种模型输入、音乐、语音和歌曲。以下为受测宿主，模型服务替身用于核对数据传输，无法证明真实模型的理解能力。

- Windows 桌面内置 CLI 0.2.2-rc.1，使用独立配置运行。
- npm CLI 0.3.0-rc.5、0.4.0-rc.1、0.4.0-rc.2。
- npm CLI 0.4.1-alpha.1，使用匹配的 Cordis 依赖组合。
- npm CLI 0.4.1-alpha.2。

**0.4.1-alpha.1 有依赖组合限制。** 在测试时直接安装解析出 `@deepseek-ai/cordis@4.3.1-alpha.2` 的环境里，即使未装耳蜗，宿主也会在 `approval` 加载时报告缺少 `systemPrompt`。在独立测试环境固定为 `@deepseek-ai/cordis@4.3.1-alpha.1`，以及同作用域下 `cordis-plugin-loader`、`cordis-plugin-group`、`cordis-plugin-include` 的 `1.3.1-alpha.1` 和 `cordis-plugin-timer@1.4.1-alpha.1` 后才完成完整通道验证。没有让耳蜗替换宿主依赖。这一版本应先确认空配置可以启动。

可选听写服务另以 0.3.0-rc.5、0.4.0-rc.1、0.4.0-rc.2、0.4.1-alpha.1、0.4.1-alpha.2 的 `dsh-experimental-speech-to-text` 模块运行。测试准备模型、听写合成普通话、保留输入音频、保留宿主选择及卸载。没有验证每个版本桌面 GUI 中的录音按钮。

## 音频和浏览器

- 真实流式工具调用读完 672.375 秒、129,096,044 字节的本机测试 WAV。选定 664 秒起点也能正确到达同一结尾。另用 423.125 秒的 MP3、FLAC、Ogg Vorbis 和 Ogg Opus 检查解码及尾段起点。3.2 小时的压缩测试用合成听感帧完成。
- Playwright 验证模拟标签页和麦克风、375 像素窄屏、暂停后设备轨道结束、恢复时重新授权、试听、回顾、关闭与失效链接。独立 Chrome 的真实 `getDisplayMedia` 测试共享一张只播放合成测试信号的本机标签页，保留约 430.76 秒的连续听感。中途暂停 8.5 秒，上传计数不变。未测试付费平台、真实麦克风或私人网页。
- 使用一份用户授权的多声部录音在本机跑过自动分段、逐句听写、分离复核及模拟同听。能找回基础识别器漏掉的区段，仍存在专名和词句误听。没有独立校准的逐字参照，不能由候选数量推断准确率。没有把录音或唱词随包分发。
- 合成中英文的持续颤音及同词多层声部样本用于检测回退。这些样本由合成语音变换得到，无法代表真人美声或各声部分别演唱不同词的合唱。
- 测试平台为 Windows x64。AST 和 HTDemucs 支持随包的 Windows / Linux x64 CPU 运行库，也可尝试 WebAssembly 后备。Kiki 需要原生 CPU 运行库。常规语音识别与分人需要相应平台的 `sherpa-onnx-node` 可选依赖。未在 Linux、macOS、ARM 或全部浏览器完成实机验证。

## 新版本复测

使用隔离环境，保持个人 DSH 设置不变。以下脚本无需连接商业模型。宿主目录应包含 `node_modules/@deepseek-ai`，并能直接解析对应版本的 Cordis、`dsh-tools`、`dsh-attachment-local`、`dsh-tool-registry-native` 或早期的 `dsh-tool-executor-native`，命令测试另需 `dsh-commands`。遇到缺少同级模块时，在隔离宿主目录显式安装对应的同版模块。

```sh
npm ci --ignore-scripts
npm test
node test/host-smoke.mjs /path/to/isolated-dsh
npm run models -- install speech
node test/dictation-smoke.mjs /path/to/isolated-dsh /path/to/authorized-speech.wav
npm pack
```

听写脚本需完整宿主的实验语音服务模块、准备好的语音包和一段有清楚话语的 WAV。面板测试另需开发机已安装 Playwright 和 Chromium。可以通过 `PLAYWRIGHT_PATH` 指向 Playwright 模块，通过 `BROWSER_PATH` 指向 Chrome 或 Chromium，然后运行 `node test/panel-smoke.mjs`。该脚本使用模拟轨道。

`node test/tab-long.mjs 420` 在独立 Chromium 实例中自动选择自己创建的唯一测试标签页，默认只播放合成信号，播放输出被禁用。它需要支持标签页共享的 Chromium。`node test/vocals-smoke.mjs 录音.mp3 file` 使用已安装的 `vocals` 离线分析你有权使用的素材，仅打印时间范围和计数。最后一个参数可选 `full`（另需 `demucs`）、`follow`（按测试时钟送入采集缓冲）或 `preview`（最近 90 秒）。

发版前在新的空配置中安装实际生成的 `.tgz`，分别以图像路由和纯文字路由运行原版音乐、语音及共听。确认听感与时间线都送达、撤销后无法再次读取，最后从 2.0.0 做一次同配置升级。
