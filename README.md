# 耳蜗 · dsh-cochlea

**让没有音频输入的模型，也能跟着音乐的起伏谈感受。**

耳蜗是 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的原生插件。它在本地分析一段音乐，把力度、音色明暗和情绪张力的变化转成一张无字听感图，或一串纯文字模型也能接收的符号。对话模型根据这些线索，自己组织回应。整个过程无需训练模型或调用云端音频服务。

[下载 v0.1.0 安装包](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v0.1.0/dsh-cochlea-0.1.0.tgz) · [快速开始](#快速开始) · [输出模式](#输出模式) · [选段与配置](#选段与配置) · [兼容性与实测](#兼容性与实测) · [开发与测试](#开发与测试)

![一段 36 秒器乐的听感图。左侧是几次相隔较远的浅蓝色起伏，中段转为连续的红色尖峰，右侧逐渐舒展、变淡。](assets/examples/cochlea-preview.png)

这张图来自一段 36 秒的原创器乐。从左往右看，开头的几次起伏之间留着长长的空隙。到了中段，红色尖峰一个接一个地出现，随后线条又慢慢舒展开来。

在一次纯文字测试中，Qwen2.5 14B 根据同一段音乐的符号和工具图例，给出了这样的回答。

> 音乐开始时较为平静，随后突然变得紧张激烈，力度显著增强，之后又逐渐平缓下来，最后趋于静止。整体起伏变化明显。

<details>
<summary>展开查看模型收到的完整符号</summary>

```text
⟦ 🟦~~ 🟦~ ⬛· 🟦~~ 🟦~ 🟦~ 🟦~~ 🟦~ 🟦~ 🟦~~ 🟦~ ⬛·
🟥!!! 🟥!!! 🟥!!! 🟥!!! 🟥!!! 🟥!!!! 🟥!!!! 🟥!!!! 🟥!!!! 🟥!!!! 🟥!!!! 🟥!!!!
🟪○○○ 🟦~~ 🟦~~ 🟦~~~ 🟦~~ 🟦~~~ 🟦~~~ 🟪○○ 🟪○○ 🟪○ ⬛· ⬛· ⟧
```

每格对应一小段时间，换行后接着读。第二行的红色表示紧张感，感叹号从三个增加到四个，表示力度增强。

</details>

## 快速开始

### 1. 安装插件

从 [v0.1.0 发行页](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/tag/v0.1.0) 下载 [dsh-cochlea-0.1.0.tgz](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v0.1.0/dsh-cochlea-0.1.0.tgz)，保存在固定位置。需要核对文件时，可下载 [SHA-256 校验文件](https://github.com/feilinshimiaobushimao/dsh-cochlea/releases/download/v0.1.0/dsh-cochlea-0.1.0.tgz.sha256)。如果下载的是 GitHub 自动生成的 `Source code` 压缩包，请先解压，在包含 `package.json` 的根目录运行 `npm pack` 生成安装包。

打开 DSH 的 **插件 → 添加插件**，粘贴 `.tgz` 文件的绝对路径，安装并确认 **耳蜗 · 音乐感知** 已启用。安装包无需解压。首次安装可能需要联网获取 npm 依赖。

<details>
<summary>使用命令行安装或卸载</summary>

在安装包所在目录打开 PowerShell，使用 DSH 桌面版自带的 `dsh` 命令管理已初始化的 `desktop` 配置。

```powershell
$packagePath = (Resolve-Path -LiteralPath '.\dsh-cochlea-0.1.0.tgz').Path
dsh plugin --profile desktop add "$packagePath"
```

卸载时运行以下命令。

```powershell
dsh plugin --profile desktop remove dsh-cochlea
```

使用其他配置时，把 `desktop` 换成对应的名称，例如 `web` 或 `headless`。如果宿主提示重启，请重启后打开新会话。详见 [DSH 命令行说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/README.zh.md)。

</details>

### 2. 选一段音乐

支持 **WAV、MP3、FLAC**，单个文件最大 **96 MiB**。默认分析前 5 分钟，单次最多 6 分钟。

- **收件目录**　在运行 DSH 的主机上创建 `~/Music/Cochlea/`，把音乐放进去。Windows 默认目录为 `%USERPROFILE%\Music\Cochlea`。对话里只需写文件名。
- **聊天附件**　在支持通用附件的 DSH 界面随消息附上一段音频。如果同一轮有多个音频，请说明要听哪一个。

**私密录音建议使用收件目录。** 耳蜗在本地处理原声，听感图或符号会交给所选对话模型。直接把原文件上传到聊天时，DSH 或服务商还可能按自己的规则处理和保存附件。

### 3. 开始对话

把 `窗边.wav` 换成你的文件名。如果这条消息只附了一份音频，可以省略文件名。

> 请用耳蜗 `cochlea_listen` 听 `窗边.wav`。从开头到结尾，哪一刻给你的感觉变了？如果没有明显的转折，也请直说。

想把注意力放在某个转折上，可以接着问。

> 再听一遍 `窗边.wav`，从第 48 秒开始听 25 秒。那股紧张感是一下子出现的，还是一点点积起来的？

**模型无法调用工具时**，可以在支持斜杠命令的 DSH 界面输入以下命令，手动生成符号。

```text
/cochlea 窗边.wav
```

命令按文件名读取收件目录。若界面支持命令附件，也可以只输入 `/cochlea` 并附上一份音频。命令会显示图例和可复制的符号，由你决定是否发给模型。输入 `/cochlea --help` 可查看帮助。

## 输出模式

| 模式 | 模型收到的内容 | 何时使用 |
| --- | --- | --- |
| `auto` | 一张图或一串符号 | 默认。模型明确支持图片且 DSH 能保存图片时用图，其余情况用符号。 |
| `image` | 1200 × 408 的无字 PNG | 只接受图片传递。图片不可用时停止并提示。 |
| `symbols` | 按时间排列的色块和符号，每次最多 42 格 | 纯文字模型，或服务商声明支持图片但实际拒绝接收时。 |

**符号兼容模式仍然使用文本 token。** 模型可能弄错片段顺序、漏掉短促的变化，甚至误报自己看到了图片。请以 DSH 工具卡上的模式标记为准。两种模式传递的都是经过压缩的听觉线索，不能据此断言模型直接听到了原声，或产生了人类的主观体验。

<details>
<summary>如何读图、读符号？再看一段轻快的音乐</summary>

![一段 24 秒的轻快器乐。金色的线条反复跳动，细小的亮点随起音出现。](assets/examples/cochlea-sunny.png)

这段 24 秒的器乐同样有密集的起音，图中却以暖色和圆弧为主。力度、活跃程度与紧张感可以各自变化。

| 线索 | 耳蜗采用的约定 |
| --- | --- |
| 颜色 | 蓝绿偏静，紫偏幽暗，红偏紧张，黄橙偏明亮。 |
| 图形 | 线条的亮度和宽度随力度起伏，尖角偏紧，圆弧偏柔。 |
| 符号 | `!` 偏紧，`+` 偏活跃，`~` 偏柔和，`○` 较平顺，`⬛·` 极弱。每格形状重复越多，力度越强。 |
| 起音 | 开启 `rhythm` 后，格尾的 `•` 越密表示起音越频繁。圆点不计入力度，也不对应精确拍数。 |

这些颜色和形状是插件的表达约定。图形经过平滑与绘制，不能当作原始波形、精确时间轴或乐谱使用。

</details>

## 选段与配置

模型调用的工具名是 `cochlea_listen`。例如，下面的参数会从第 48 秒开始分析 25 秒，并在符号中加入起音提示。

```json
{
  "file": "窗边.wav",
  "start": 48,
  "seconds": 25,
  "channel": "symbols",
  "rhythm": true
}
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `file` | 省略 | 取最近一条用户消息中唯一的音频附件。指定文件名时优先查找同一会话中最近的同名附件，再查收件目录。拒绝路径和网址。 |
| `start` | `0` | 起始秒数，范围 0–3600。 |
| `seconds` | `300` | 每次请求 3–360 秒，到文件末尾自动截断，有效音频至少 2 秒。 |
| `channel` | `auto` | 可选 `auto`、`image`、`symbols`。宿主固定模式优先。 |
| `rhythm` | `false` | 仅影响符号输出。需要观察起音疏密时再开启。 |

长曲可按 0、300、600 秒依次续听。每次调用都会单独调整音量基准。要比较两处的强弱，尽量把它们放在同一个选区里。

<details>
<summary>更换收件目录、限制文件访问或固定输出模式</summary>

启动 DSH 前设置环境变量 `DSH_COCHLEA_DIR`，可更换收件目录。也可以在目标 profile 的 `cordis.patch.yml` 里添加覆盖项。以下示例固定使用符号，只允许读取会话附件。

```yaml
- id: cochlea
  config:
    channel: symbols
    inbox: false
```

- `inbox` 可填绝对路径，优先于环境变量。设为 `false` 时关闭收件目录。耳蜗只接受目录内的普通文件，不递归扫描，拒绝符号链接和硬链接。
- 将 `channel` 固定为 `image` 会同时关闭手动生成符号的 `/cochlea` 命令。若要允许每次调用自由选择模式，设为 `auto`。
- 每个插件实例同时处理一个请求。推理约 110 秒超时，遇到超时可缩短选区后再试。

</details>

## 工作原理

1. [音频解码](audio.js)将输入转换为 48 kHz 单声道采样。
2. [本地推理](ear.js)用 CLAP 音频编码器和 ABook Student A 的预训练权重，通常以 4–10 秒为一段估计情绪变化，同时每 0.1 秒提取力度、起音和频谱明暗。
3. [听感映射](sense.js)把这些随时间变化的线索绘成图或编码成符号。[插件入口](index.js)根据[适配层](compat.js)检测到的模型与宿主能力选择输出方式。

音频分析通过 ONNX Runtime 和 WebAssembly 在本地 CPU 上运行。插件直接分析混合音频，无需分轨、转写歌词或配备 GPU。对话模型仍沿用 DSH 的服务配置。

[ABook 情绪模型](https://huggingface.co/Ntanhpro/abook-music-student?library=transformers)的训练数据限于器乐背景音乐。耳蜗可以处理带人声的歌曲，但对唱腔情绪的判断尚未验证。歌词里的反讽和听者的个人回忆，也很难仅从声音中还原。

## 兼容性与实测

v0.1.0 声明的最低 DSH 版本为 `0.2.2-rc.1`。插件按接口能力适配，不固定最高版本或模型名单。未来版本如果更改工具协议，仍需复测。

| 验证范围 | Windows 测试结果 |
| --- | --- |
| 主工具 | 从 `0.2.2-rc.1` 到 `0.4.0-rc.1` 的 19 个版本通过组件测试。 |
| 手动命令 | 18 个版本通过。`0.2.3-alpha.1` 的命令服务在加载插件前报错，该版仅验证了不挂载命令服务的主工具。 |
| 完整 DSH 启动 | `0.2.2-rc.1`、`0.3.0-rc.5`、`0.4.0-rc.1` 在独立的 `headless` 配置中通过 Native 和 PTC 的图片、符号传递测试。 |

在本地 Ollama 实验中，Qwen2.5 7B 和 14B 都能调用耳蜗，描述音乐的大致起伏。7B 曾把收到的符号说成一张图。

另一次测试把上面的 36 秒样本分成三段，调换顺序后让模型选出最紧张的一段。14B 三次都选对，7B 只选对一次。实验中只开放了耳蜗一个工具，也用这份样本调整过映射规则。这组结果不能用来推算其他曲目的识别准确率。

## 开发与测试

源码开发需要 Node.js 22.14.0 或更高版本。运行 DSH 时还需满足对应宿主的版本要求。在带有 `package-lock.json` 的仓库根目录执行以下命令。

```sh
npm ci --ignore-scripts
npm test
npm pack
```

`npm test` 包含 26 项测试，覆盖解码、模型推理、静音、输出切换、文件访问边界和取消等行为。若已另行安装目标版本的 DSH 模块，可运行[跨版本测试](test/host-smoke.mjs)。路径指向包含 `node_modules` 的宿主项目根目录。

```sh
node test/host-smoke.mjs /path/to/dsh-project
```

## 许可与致谢

插件代码、测试与文档采用 [MIT 许可](LICENSE)。内置的 CLAP 音频编码器和 ABook 情绪模型参数采用 [Apache-2.0 许可](assets/Apache-2.0.txt)。ONNX Runtime 及其他依赖保留各自的许可。模型来源、转换方式、校验值与第三方声明见 [NOTICE.md](NOTICE.md)。
