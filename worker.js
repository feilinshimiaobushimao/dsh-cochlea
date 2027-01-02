import {parentPort,workerData as opts} from 'node:worker_threads'
import {once} from 'node:events'
import {resample,assert} from './audio.js'
import {pieces,seam} from './decode.js'
import {analyze,createEar,envelope} from './ear.js'
import {Journey} from './journey.js'

const {data,file,start=0,seconds,mode='music',source,needSamples,needSeparation}=opts
const ask=async(message,transfer=[])=>{
  const answer=once(parentPort,'message')
  parentPort.postMessage(message,transfer)
  return (await answer)[0]
}
async function* stream(){
  while(true){
    const part=await ask({pull:true})
    if(!part)return
    yield part
  }
}
const music=['music','song','all'].includes(mode)
async function* audio(){
  if(source==='live'){
    const rate=opts.rate
    const context=x=>x&&opts.lyrics?resample(x,rate,16000):undefined
    const block=(a,b,before,after)=>({samples:resample(data.subarray(a,b),rate),duration:(b-a)/rate,start:a/rate,
      side:opts.side?resample(opts.side.subarray(a,b),rate):undefined,before:context(before),after:context(after)})
    if(opts.lyrics&&data.length>60*rate){
      // A one-off 61–90 s live preview gets the same overlapping cores
      // as a local recording. Continuous follow provides shorter cores.
      const cut=seam(data,rate,54)
      yield block(0,cut,undefined,data.slice(cut,cut+6*rate))
      yield block(cut,data.length,data.slice(cut-6*rate,cut))
    }else yield block(0,data.length,opts.before,opts.after)
  }else{
    yield* pieces(data?[data]:stream(),{file,start,bytes:data?.length??opts.bytes,
      minimum:music?2:opts.dictation ? .1 : .35,seconds:opts.dictation?seconds+1:seconds,
      context:opts.lyrics,stereo:mode==='song'||mode==='all'})
  }
}
let ear,step='decode'
try{
  const journey=new Journey(mode)
  const dictation=[]
  for await(const block of audio()){
    const {samples:input,duration,side}=block
    const origin=start+block.start
    if(opts.dictation){
      assert(block.start+duration<=seconds,'单次语音输入不支持超过 360 秒的录音。')
      dictation.push(resample(input,48000,16000))
      continue
    }
    step='inference'
    let frames,segments
    if(music){
      ear??=await createEar()
      const result=await analyze(input,ear)
      frames=result.frames
      if(mode!=='music')segments=result.segments.map(({start,end,valence,energy,tension,novelty,quiet})=>(
        {start,end,valence,energy,tension,novelty,quiet}))
    }else{
      frames=envelope(input).map(({db,level,hit,brightness})=>({
        db,level,hit,brightness,v:0,a:0,t:0,soft:0,nostalgia:0,shade:0,power:0,light:0,play:0,novelty:0
      }))
    }
    const quiet=frames.every(f=>f.level<.04)
    let notes
    if(mode!=='music'){
      const samples=needSamples?resample(input,48000,16000):undefined
      const mix=needSeparation?resample(input,48000,44100):undefined
      const stereo=side&&needSamples&&side.some(x=>Math.abs(x)>.0001)?
        resample(side,48000,needSeparation?44100:16000):undefined
      const {before,after}=block
      const part={start:origin,duration,samples,mix,side:stereo,segments,quiet,before,after,last:block.last}
      notes=await ask({part},[samples?.buffer,mix?.buffer,stereo?.buffer,before?.buffer,after?.buffer].filter(Boolean))
    }else parentPort.postMessage({progress:origin+duration})
    journey.append({start:origin,end:origin+duration,frames,quiet,notes})
    step='decode'
  }
  step='render'
  if(opts.dictation){
    const samples=new Float32Array(dictation.reduce((s,x)=>s+x.length,0))
    let at=0
    for(const part of dictation){samples.set(part,at);at+=part.length}
    parentPort.postMessage({result:{samples,duration:samples.length/16000}},[samples.buffer])
  }else parentPort.postMessage({result:journey.render(opts)})
}catch(e){
  const hint=step==='decode'?'请检查文件内容、时长及格式。':'请检查模型资产、可用内存与 ONNX Runtime 的安装。'
  parentPort.postMessage({error:step==='decode'&&/^([\u4e00-\u9fa5]|WAV)/.test(e?.message)?e.message:hint})
}finally{await ear?.close()}
