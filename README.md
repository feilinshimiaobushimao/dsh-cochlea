# 耳蜗 2.1 · dsh-cochlea

**让没有音频输入的 DSH 模型，也能跟着一首歌从前奏听到尾声。**

**[下载耳蜗 v2.1.0 安装包（.tgz）](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v2.1.0/dsh-cochlea-2.1.0.tgz)** · [版本说明](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/tag/v2.1.0) · [SHA-256 校验文件](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v2.1.0/dsh-cochlea-2.1.0.tgz.sha256)

在 DSH 的 **插件 → 添加插件** 中选择下载好的 `.tgz`，无需解压。GitHub 自动生成的 Source code 压缩包供开发使用。

同一句「我没事」，说到一半停住、尾音轻轻上扬，或被突然安静下来的伴奏衬出来，听起来会很不一样。耳蜗把音乐起伏、听写和语气线索放在同一条时间线上，由当前对话模型解释它们之间的关系。

[快速开始](#快速开始) · [在线同听](#在线同听) · [美声与合唱](#美声与合唱) · [模型安装](#模型安装) · [命令](#命令) · [参数和配置](docs/reference.md) · [跨版本实测](docs/compatibility.md) · [来源和许可](NOTICE.md)

![DSH 对话输入栏中的耳蜗按钮与聆听方式选择面板](assets/examples/cochlea-dsh.png)

## 2.1 更新

- **听完整首**。本地文件默认分段处理到结尾。在线连续跟听从本次共享的起点累积，超过 6 分钟仍能回顾开头。长内容会压缩到整幅听感图或一组有序符号，细节会有损失。
- **辨认演唱**。针对对话检测容易漏掉的拖长音和合唱，加入歌声检测、可选逐句唱词模型、重叠窗口及多路复听。各路结果有分歧时会标明。
- **在对话里启动同听**。点击输入栏的「耳蜗」，选择聆听方式，打开同听页或模型管理。原有命令继续保留。
- **暂停采集**。立即释放浏览器音源，保留本次听感。继续时需重新授权。点「结束共享并清空」会丢弃本次缓存。

插件沿用 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `dsh-cochlea` 包名和 `cochlea_listen` 工具名。无需训练、Python 环境、云端听觉 API 或独立常驻服务。

> 视觉模型接收无字听感图。纯文字模型接收符号，符号仍是文本 token。两种表达都属于间接感知，无法证明模型听到了原声或拥有人的主观感受。语义模式会另外提供文字。

## 快速开始

1. 下载 [dsh-cochlea-2.1.0.tgz](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v2.1.0/dsh-cochlea-2.1.0.tgz)。在 DSH 的「插件 → 添加插件」中选择这个文件，也可以粘贴它的绝对路径。首次安装通常需要联网获取 npm 依赖。从 0.1.0 或 2.0.0 升级时，在原来的配置中添加新版包，按宿主提示重新加载并确认版本为 `2.1.0`。
2. 启用插件，打开新对话。**只听音乐起伏可直接使用**。听人声时，点击输入栏「耳蜗 → 模型管理」，按用途安装下方的组合。
3. 将允许分析的文件附在对话中，或放入运行 DSH 的电脑上的 `~/Music/Cochlea`。Windows 默认目录为 `%USERPROFILE%\Music\Cochlea`。在对话里写具体文件名即可。

| 你可以这样说 | 工具模式 |
| --- | --- |
| 用耳蜗听完整首《窗边.wav》，从前奏到尾声，情绪怎么变化？给出转折的大致时间。 | `music`，要时间就用 `detail=full` |
| 请用歌曲模式听《傍晚.flac》，对照唱词、唱法和伴奏。听不清的地方留空。 | `song` |
| 听这两个人在说什么。哪一句的停顿或尾音变化最明显？ | `speech` |
| 除了说话声，周围还发生了什么？标出大致时间和不确定处。 | `environment` |
| 综合听前 30 秒，把话意、语气和周围声音放在一起解释。 | `all` |

支持 WAV、MP3、FLAC、Ogg Opus、Ogg Vorbis、AMR-NB 和 AMR-WB。文件分析已移除 96 MiB 及 360 秒的插件上限。超过 8 MiB 分块读取，默认听到文件结束。可用 `start` 和 `seconds` 精听某段。DSH 自身的上传大小、工具执行时长及设备资源仍会限制处理。大文件建议放收件目录。M4A、WebM、原始 SILK 暂不支持直接解码。

## 在线同听

1. 在当前对话点击 **耳蜗 → 音乐起伏 → 打开同听页**。需要唱词时选择「歌曲与唱词」。使用运行 DSH 的电脑上的 Chrome 或 Edge。弹窗被拦截时点「手动打开」。
2. 确认你有权分享声音并已取得所需同意。保留「连续跟听」勾选，选择标签页或窗口，在系统选择器里勾选「共享音频」。也可以单独选麦克风。
3. **先开始采集，再播放音乐**。播放结束时点击「暂停采集」。播放软件要单独暂停，采集暂停期间的声音无法补回。
4. 保持同听页打开。点击「回顾整段跟听」查看本机预览，或回到原对话说「请用耳蜗回顾这次完整跟听，按顺序说说情绪怎么变化」。工具会补齐尚未处理的尾段。
5. 要继续就点「继续采集」并重新选择同类音源。确定听完后再点「结束共享并清空」。关闭同听页、结束浏览器共享或撤销面板也会结束本次共享。

![在线同听中的暂停采集、整段回顾和最近片段试听](assets/examples/cochlea-active.png)

| 功能 | 保留范围 | 适用场景 |
| --- | --- | --- |
| 连续跟听 `follow` | 从本次共享开始的听感和所选语义线索 | 整首回顾。通常每 24 秒分析，歌曲与综合模式每段 48 秒，另取前后最多 6 秒辅助辨词 |
| 最近片段 `live` | 内存中最近 90 秒的滚动原声 | 重新分析最近 3–90 秒，默认 20 秒。适合复核某句或切换模式 |

暂停会停止采集，保留已有原声缓冲和派生结果。回顾只包含实际采到的内容，时间从本次采集开头算。长时间线会合并相邻段落、抽样文字，保留前中后各部分。设备跟不上时优先保留音乐起伏并提示跳过的听写，确实丢失的时段用斜纹、`⬜⋯` 和时间提示标出。

耳蜗只接受用户主动授权给浏览器的声音。它不登录网站、不打开歌曲网址、不下载音源，也不绕过付费或播放保护。个别来源会拒绝共享或返回静音。碰到这种情况请停止共享。播放权限与分享权限可能不同。

[查看等待连接时的面板](assets/examples/cochlea-panel.png) · [查看暂停后的面板](assets/examples/cochlea-paused.png)

## 美声与合唱

**优先安装「逐句唱词增强」**，选择「歌曲与唱词」。默认先试自动语言。已知演唱语言时也可以指定。希望复核可再装 `demucs`，让模型使用歌曲模式和 `detail=full`，或在同听页选择「歌曲和唱词」试听最近片段。

- `vocals` 使用 [Echora Kiki](https://huggingface.co/hcxlabs/echora-kiki) 和 AST。从原混音生成带时间的候选。分段交界有前后文，跨界句按时间归属，减少切词或重复。此增强包需要 Windows 或 Linux x64 的 CPU 运行库、可写模型缓存及数 GiB 空闲内存。
- `recheck` 使用 [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR)、语音检测、HTDemucs 和 AST。可选择 `qwen3-asr` 对照混音、分离人声和可用的立体声线索。连续跟听优先保证播放进度，详细复核适合本地文件或最近片段。
- 仍可使用原来的 `song` 包。歌唱和合唱声学线索能帮助找回对话检测漏掉的区域。**同一句的多个候选可能一起听错**。专名、美声咬字、强混响、同一时刻唱不同词的声部尤其困难。插件无法保证逐字准确，也不会把每个声部自动拆成独立歌词。
- 已有可用的带时间唱词时，可把同名 UTF-8 `.lrc` 放入收件目录，在指定本地歌曲时显式开启 `reference`。结果分别标出「用户 LRC」和「听写」。不在线搜索、补词或把参照当作识别结果。

## 模型安装

按需点击安装才会请求模型。默认来源为 Hugging Face，也可在未固定来源时选用第三方 HF-Mirror。依照[固定清单](assets/models.json)逐文件校验大小和 SHA-256，完整通过后启用。共享组件只需下载一次。

| 组合 | 用途 | 从空缓存下载约 |
| --- | --- | ---: |
| 内置 | 音乐情绪倾向、力度、音色和起伏 | 0 |
| `speech` | Silero VAD 和 SenseVoice，适合多语种对话、语气和可选 DSH 听写 | 230 MiB |
| `speakers` | pyannote 分段与 3D-Speaker 匿名聚类，配合语音包使用 | 39 MiB |
| `song` | Whisper Base、Silero VAD、HTDemucs 和 AST | 408 MiB |
| `vocals` | 逐句唱词增强，含 Kiki 和 AST | 1,830 MiB |
| `recheck` | 多路复听，含 Qwen3-ASR、Silero VAD、HTDemucs 和 AST | 1,196 MiB |
| `environment` | AST 声景和乐器候选 | 87 MiB |
| `recommended` | 语音、匿名分人、基础歌曲和环境声 | 675 MiB |
| `all` | 以上各组，另含 Whisper Small 和 Paraformer | 3,951 MiB |

DSH 提供兼容的 `speechToText` 服务时可选「耳蜗 · 本地语音」。它复用 `speech` 包，只将听写交给输入框，保留原有默认提供方。此独立短录音接口仍限制 96 MiB 和 360 秒，音乐文件及连续跟听不受该限制。

## 听感图和符号

![音乐起伏听感图示例](assets/examples/cochlea-preview.png)

从左到右阅读，换行接续。长曲最多四行。厚度、亮度随力度变化，尖角偏紧，圆弧偏柔。`music` 默认没有文字。`detail=full` 增加实际时间刻度，长曲还会给出分段变化估计。没有时间刻度时，只能估计前、中、后段。

纯文字路由会看到类似 `⟦ 🟦~~ 🟩~~ 🟥!!! 🟧++ ⬛· ⟧` 的符号。蓝绿偏静，紫偏幽暗，红偏紧张，黄橙偏明亮，黑色表示极弱。标点越多，力度越强。`rhythm` 增加起音密度提示。语音和环境模式的图或符号只表示强弱和起音。颜色是插件约定，无法据此确定曲名或歌手感受。

## 命令

兼容旧宿主或没有输入栏按钮的界面。命令输出留在 DSH，用户可决定是否转交给模型。

```text
/cochlea --panel
/cochlea --status
/cochlea --install vocals
/cochlea --full 长篇.wav
/cochlea --song --asr kiki --language en --full 合唱.mp3
/cochlea --song --asr qwen3-asr --start 125 --seconds 30 合唱.mp3
/cochlea --speech --speakers 2 对话.ogg
/cochlea --live --speech --seconds 15
/cochlea --follow --full
/cochlea --stop
```

<details>
<summary>PowerShell 安装与回退</summary>

在安装包目录执行。示例使用 `desktop`，请按实际配置替换。

```powershell
$packagePath = (Resolve-Path -LiteralPath '.\dsh-cochlea-2.1.0.tgz').Path
dsh plugin --profile desktop add "$packagePath"
```

回退时重新添加保存的旧版安装包。移除可用 `dsh plugin --profile desktop remove dsh-cochlea`。可选模型在独立缓存目录内，卸载插件时不会自动删除。

</details>

## 隐私与误差

- 解码和声学推理在 DSH 主机进行。工具只返回听感图、符号或所选模式的文字。原件作为聊天附件上传时，DSH 或服务商可能另行接收及保存。私密素材优先放本地收件目录或仅在面板试听。
- 同听页不会自动向模型发消息。调用工具后，图、符号、听写和用户 LRC 可能由 DSH 发给所选模型服务。结束共享不会删除已发出的结果、历史或剪贴板内容。
- 尾音、较强音、颤音和声景只能作为线索。说话人编号在每一分段内独立，不能确定身份。设备较慢时可以先选短段测试。

## 开发与验证

使用同时满足目标 DSH 和插件要求的 Node.js。在仓库根目录执行。

```sh
npm ci --ignore-scripts
npm test
npm run models -- status
npm pack
```

查看[参数和故障处理](docs/reference.md)、[跨版本实测及复现](docs/compatibility.md)和[第三方声明](NOTICE.md)。项目代码采用 [MIT](LICENSE) 许可，各第三方资产另有许可。
