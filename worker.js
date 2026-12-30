import { parentPort,workerData } from 'node:worker_threads'
import { decode } from './audio.js'
import { analyze, createEar } from './ear.js'
import { paint, pulses } from './sense.js'

const {data,file,start,seconds,image,rhythm}=workerData
let ear, step='decode'
try {
  const input=await decode(data,file,start,seconds)
  step='inference'
  ear=await createEar()
  const result=await analyze(input,ear)
  const png=image?paint(result.frames):null
  parentPort.postMessage({symbols:pulses(result.frames,rhythm),png,duration:result.duration})
} catch(e) {
  const hint=step==='decode'?'请检查文件内容、时长及格式。':'请检查模型资产、可用内存与 ONNX Runtime 的安装。'
  parentPort.postMessage({error:step==='decode'&&/^([\u4e00-\u9fa5]|WAV)/.test(e?.message)?e.message:hint})
} finally {await ear?.close()}
