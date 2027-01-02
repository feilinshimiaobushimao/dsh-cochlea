# dsh-cochlea 2.1.0 · 来源和许可

项目编写的 JavaScript、构图脚本、测试与使用说明采用 [MIT](LICENSE)。下述第三方资产保留各自的许可和声明。

## 内置预训练模型

上游为 [Ntanhpro/abook-music-student 固定版本](https://huggingface.co/Ntanhpro/abook-music-student/tree/b784077fa29764e6eff0b093721627e1f53add93)。按[上游各文件许可表](assets/WEIGHTS.md)选取其中两个标为 Apache-2.0 的文件。包内附有 [Apache License 2.0 全文](assets/Apache-2.0.txt)。

| 包内文件 | 来源与处理 |
| --- | --- |
| `assets/clap_audio_fp16.onnx` | © LAION，源自 [CLAP HTSAT unfused](https://huggingface.co/laion/clap-htsat-unfused)。直接使用 ABook 发布的 ONNX 音频编码器，字节未改。 |
| `assets/head.f32` | ABook project。由上游 `student_head_A.npz` 转换，按顺序提取 mu、sd、coef、intercept，以小端 float32 按行连续排列，分别含 512、512、8192、16 个值。移除归档、其余数组与元数据。这是经过修改的文件，保留参数原数值。 |

以下为 SHA-256 摘要。

```text
484bebfc9f42d3a22fc75e35c9027d543cc6c191031abf510a55392d5c1dbdd9  clap_audio_fp16.onnx
3fcb54b598dd9b3c42cdacd68bb9938ceb68e65c4895a8133c75066aec7080f7  student_head_A.npz (upstream)
03a9258aad4a07bfffebfbbe0ab6122617e0d50f603969fcd4bb03fb0b921e4a  head.f32
```

可用 NumPy 从上游文件复核转换结果。不要对未知文件启用 pickle。

```python
import numpy as np
with np.load("student_head_A.npz", allow_pickle=False) as src:
    raw = b"".join(np.asarray(src[key], dtype="<f4").tobytes(order="C")
                   for key in ("mu", "sd", "coef", "intercept"))
assert len(raw) == 36928
with open("head.f32", "xb") as output:
    output.write(raw)
```

前端频谱参数、输出顺序和线性校正参考 [ABook 固定源码](https://github.com/ntanhpro1221/ABook/tree/ceba0f70bdfe628a881c47ed175d22df55bf28e8) 中的 music_mel.py、music_student.py 及[模型说明](https://huggingface.co/Ntanhpro/abook-music-student)。本项目自行实现 JavaScript 前端、选区分窗、时间平滑、听感图和符号映射。插件逐窗计算时序变化，不能直接套用上游整曲标签的评测数字。未包含 MuQ、文本塔、曲库或训练数据。

## ONNX Runtime

© Microsoft Corporation. [ONNX Runtime Web 1.31.1](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1) 的 `dist/ort.node.min.mjs`、`dist/ort-wasm-simd-threaded.mjs`、`dist/ort-wasm-simd-threaded.wasm` 原样置于 `assets/ort/`，仅加载 CPU / WebAssembly 路径。随附上游 [MIT 许可](assets/ort/LICENSE) 和 [第三方声明](assets/ort/ThirdPartyNotices.txt)。不需要安装 GPU Runtime 或启用依赖构建脚本。

为适应不运行安装脚本的插件宿主，另从 [onnxruntime-node 1.31.1](https://www.npmjs.com/package/onnxruntime-node/v/1.31.1) 选取 `dist` 下四个 JS 文件、Windows x64 与 Linux x64 的 Node 绑定及 CPU 动态库，按上游路径原样放在 `assets/ort-cpu/`。该目录的最小 `package.json` 由本项目提供。适用同版本 Microsoft [MIT 许可](assets/ort/LICENSE) 和 [第三方声明](assets/ort/ThirdPartyNotices.txt)。可查阅[文件摘要](assets/ort-cpu.sha256)。原始 npm 归档的完整性字段如下。

```text
sha512-ijnSghbDHVWaQ2nDPmVccPlCHI8kH1Mx1aJ4a/qzRP16bBcVs4E3EqZQKZCkhWnbqN1tuQWxagimFtDpbPYYQw==
```

## 声音类别与可选模型

`assets/audioset.json` 从 [Xenova AST 固定配置](https://huggingface.co/Xenova/ast-finetuned-audioset-10-10-0.4593/blob/249a1fbf0286b40e7f1ed687a8ae396997bf7dc6/config.json) 提取 527 个类别名，按模型编号重排为列表。源类别归属 Google AudioSet。参见 [Google AudioSet 发布页](https://research.google.com/audioset/download.html)，数据集采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，本体采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。该类别列表按 CC BY-SA 4.0 提供。本项目未包含 AudioSet 的声音片段。

语音模型选型和下载清单中前七种组件的部分元数据参考 [iTraceur/dsh-voice-to-text 0.2.3](https://www.npmjs.com/package/dsh-voice-to-text/v/0.2.3)，© 2026 iTraceur，附 [MIT 许可](assets/voice-to-text-LICENSE)。音频推理、会话权限、模型管理及语义时间线由耳蜗独立实现。无需安装另一个 DSH 插件。

下面各项为用户按需取得的第三方文件，未装入插件归档和源码包。模型权重、词表及转换版本各有其适用条款，项目的 MIT 许可不覆盖它们。请在下载、使用或重新分发前核对各自的模型卡、原项目及相关条件。部分转换仓库对许可标注有限。固定地址和校验值只用于复现文件。每个文件的摘要及大小见[模型清单](assets/models.json)。

| 组件 | 下载所用固定修订 | 原项目 |
| --- | --- | --- |
| `whisper-base` | [csukuangfj/sherpa-onnx-whisper-base](https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/tree/bb53ee204431c90d314c1cc08d28d23e5b7927cc) | [Whisper](https://github.com/openai/whisper) |
| `whisper-small` | [csukuangfj/sherpa-onnx-whisper-small](https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/tree/8f3c18b358db4d1f2fc1eae49d75cd20989e4309) | [Whisper](https://github.com/openai/whisper) |
| `paraformer` | [csukuangfj/sherpa-onnx-paraformer-zh-2023-09-14](https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-2023-09-14/tree/def027084691107096b5ebba69785756d63de6c5) | [FunASR](https://github.com/modelscope/FunASR) |
| `sensevoice` | [csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07) | [SenseVoice](https://github.com/FunAudioLLM/SenseVoice) |
| `diarization` | [csukuangfj/sherpa-onnx-pyannote-segmentation-3-0](https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/tree/9403a6902bb58e3d5ae8c7e77c3422de279db2e0) | [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) |
| `embedding` | [csukuangfj/speaker-embedding-models](https://huggingface.co/csukuangfj/speaker-embedding-models/tree/7829dca2f727a909e19d85983779c16db91a8f98) | [3D-Speaker](https://github.com/modelscope/3D-Speaker) |
| `vad` | [csukuangfj/vad](https://huggingface.co/csukuangfj/vad/tree/fba88cd2e921609e7675c3aaf51e0b9b295da4bc) | [Silero VAD](https://github.com/snakers4/silero-vad) |
| `demucs` | [Ghilda/htdemucs-onnx](https://huggingface.co/Ghilda/htdemucs-onnx/tree/850cd89461d0817276337061c29e6abceb86d75f) | [Demucs](https://github.com/facebookresearch/demucs) |
| `ast` | [Xenova/ast-finetuned-audioset-10-10-0.4593](https://huggingface.co/Xenova/ast-finetuned-audioset-10-10-0.4593/tree/249a1fbf0286b40e7f1ed687a8ae396997bf7dc6) | [AST](https://github.com/YuanGongND/ast) |
| `kiki` | [hcxlabs/echora-kiki](https://huggingface.co/hcxlabs/echora-kiki/tree/b35a2d893c8c287c6f77da7c2931ac17df0b90df) | [MOSS-Transcribe-Diarize](https://github.com/OpenMOSS/MOSS-Transcribe-Diarize) |
| `qwen3-asr` | [csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25](https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/tree/68818b2313fe77bd06f6a7c5068ff3ef59d02b8a) | [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) |

### 逐句唱词推理图

Echora Kiki 由上游基于 OpenMOSS 继续微调。请参阅随包保留的 [上游 NOTICE](assets/kiki/NOTICE) 和 [Apache-2.0 条款](assets/kiki/Apache-2.0.txt)。原项目与模型作者各自保有相关权利。

耳蜗根据固定权重的张量布局和上游处理器参数，用本项目的 [构图脚本](tools/build-kiki.py) 生成两份 CPU 推理图。相较上游 PyTorch 实现，前端在 JavaScript 计算频谱、时间标记及位置特征，ONNX 图分为固定 30 秒声学编码器与带缓存的逐词解码器。图内含布局常量和外部权重引用，未包含可选权重或分词器，也不会执行模型仓库中的 Python 代码。

复现图时，另备 Python 3.11+、NumPy、onnx 1.19.1，运行 `python tools/build-kiki.py 已校验的kiki目录 已存在的输出目录`。图和安装后的外部权重分别校验。

```text
7695b0b5e8550c7314dd4d637095b7476fb1668a125e330a4150579e9081846c  kiki-encoder.onnx
8a11be86fa88c3116baaa6989dc362fdd25833609910d8bb7514b1f4eadc70a6  kiki-decoder.onnx
```

## 由包管理器安装的依赖

直接依赖包括 [Undici](https://github.com/nodejs/undici)、[ONNX Runtime Common](https://github.com/microsoft/onnxruntime)、[fft.js](https://github.com/indutny/fft.js)、[pngjs](https://github.com/pngjs/pngjs)、[mpg123-decoder、FLAC 和 Ogg Vorbis 解码器](https://github.com/eshaz/wasm-audio-decoders)、[Opus 和 AMR 解码器](https://github.com/audiojs/decode)。人声识别与分人使用可选依赖 [sherpa-onnx-node](https://github.com/k2-fsa/sherpa-onnx) 及对应操作系统的预编译运行库。版本见 [package.json](package.json)。底层编解码库、运行库和间接依赖依各自发行包中的条款提供。插件包不包含 `node_modules`。

DeepSeek Harness、各上游项目及模型提供方均为独立项目或主体。本项目没有获得上述主体的官方认证。
