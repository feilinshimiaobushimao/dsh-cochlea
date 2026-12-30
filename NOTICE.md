# dsh-cochlea 0.1.0 · 来源和许可

项目编写的 JavaScript、测试与使用说明采用 [MIT](LICENSE)。下述第三方资产保留各自的许可和声明。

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

前端频谱参数、输出顺序和线性校正参考 [ABook 固定源码](https://github.com/ntanhpro1221/ABook/tree/ceba0f70bdfe628a881c47ed175d22df55bf28e8) 中的 music_mel.py、music_student.py 及[模型说明](https://huggingface.co/Ntanhpro/abook-music-student)。本项目自行实现 JavaScript 前端、选区分窗、时间平滑、听感图和符号映射。插件逐窗计算时序变化，不能直接套用上游整曲标签的评测数字。未包含 MuQ、文本塔、曲库、训练数据或其他模型。

## ONNX Runtime

© Microsoft Corporation. [ONNX Runtime Web 1.31.1](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1) 的 `dist/ort.node.min.mjs`、`dist/ort-wasm-simd-threaded.mjs`、`dist/ort-wasm-simd-threaded.wasm` 原样置于 `assets/ort/`，仅加载 CPU / WebAssembly 路径。随附上游 [MIT 许可](assets/ort/LICENSE) 和 [第三方声明](assets/ort/ThirdPartyNotices.txt)。不需要安装 GPU Runtime 或启用依赖构建脚本。

## 由包管理器安装的依赖

直接依赖为 onnxruntime-common、fft.js、pngjs、mpg123-decoder 和 @wasm-audio-decoders/flac。确切版本见 [package.json](package.json)。解码器封装、底层编解码库和间接依赖按相应发行包的独立条款提供。上游见 [wasm-audio-decoders](https://github.com/eshaz/wasm-audio-decoders)、[fft.js](https://github.com/indutny/fft.js)、[pngjs](https://github.com/pngjs/pngjs)、[ONNX Runtime](https://github.com/microsoft/onnxruntime)。本发布包不包含 node_modules。

DeepSeek Harness、LAION、ABook 和 Microsoft 均为独立项目或主体。本项目没有获得上述主体的官方认证。
