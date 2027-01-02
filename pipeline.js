import {Worker} from 'node:worker_threads'
import {fork} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {available,options as modelOptions,runtimes} from './models.js'
import {references,report} from './timeline.js'
import {engines,assert,validate,cap,resample} from './audio.js'
import {rms} from './neural.js'
import {joinBoundary} from './singing.js'

function interrupted(signal){
  return signal?.reason??new Error('聆听已取消。')
}
function waitFor(child,signal,timeout,send){
  return new Promise((resolve,reject)=>{
    let done=false
    const settle=(fn,value)=>{
      if(done)return
      done=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      fn(value)
    }
    const fail=()=>settle(reject,new Error('本地推理未完成。请检查运行库或可用内存。'))
    const abort=()=>settle(reject,interrupted(signal))
    const timer=setTimeout(()=>settle(reject,new Error('聆听超时，请缩短选区。')),timeout)
    signal?.addEventListener('abort',abort,{once:true})
    child.once('message',r=>r.failed?fail():r.error?settle(reject,new Error(r.error)):settle(resolve,r))
    child.once('exit',fail)
    child.on('error',fail)
    if(signal?.aborted)abort()
    else if(send)child.send(send,e=>{if(e)fail()})
  })
}
// One decoder and one music model for the whole file. The worker pulls
// bytes and waits for each semantic pass, so long inputs cannot queue PCM.
async function baseRun(source,options,signal,analyze){
  signal?.throwIfAborted()
  const stream=source.stream?.()
  const transfer=[...new Set([source.data,source.side,source.before,source.after]
    .filter(x=>x&&x.byteOffset===0&&x.byteLength===x.buffer.byteLength).map(x=>x.buffer))]
  const worker=new Worker(new URL('./worker.js',import.meta.url),{
    execArgv:[],workerData:{...options,data:source.data,side:source.side,file:source.file,bytes:source.bytes,rate:source.rate,
      before:source.before,after:source.after},
    transferList:transfer})
  let timer
  try{
    return await new Promise((resolve,reject)=>{
      let done=false
      function settle(fn,value){
        if(done)return
        done=true
        clearTimeout(timer)
        signal?.removeEventListener('abort',abort)
        fn(value)
      }
      const abort=()=>settle(reject,interrupted(signal))
      function watch(){
        clearTimeout(timer)
        timer=setTimeout(()=>settle(reject,Error('单段解码或听感分析超时。')),120000)
      }
      const fail=()=>settle(reject,Error('音频进程意外退出，请检查可用内存。'))
      worker.once('exit',fail)
      worker.on('error',fail)
      worker.on('message',async msg=>{
        if(done)return
        try{
          if(msg.error)return settle(reject,Error(msg.error))
          if(msg.result)return settle(resolve,msg.result)
          watch()
          if(msg.pull){
            const {value,done:end}=await stream.next()
            if(!done)worker.postMessage(end?null:value,end?[]:[value.buffer])
          }else if(msg.part){
            clearTimeout(timer)
            const notes=await analyze(msg.part)
            if(!done){watch();worker.postMessage(notes)}
          }
        }catch(e){settle(reject,e)}
      })
      watch()
      signal?.addEventListener('abort',abort,{once:true})
      if(signal?.aborted)abort()
    })
  }finally{
    clearTimeout(timer)
    await worker.terminate()
    await stream?.return?.()
  }
}
export async function job(kind,samples,models,options,signal){
  signal?.throwIfAborted()
  const env={ELECTRON_RUN_AS_NODE:'1'}
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','USERPROFILE','HOME','LANG','PATH','LOCALAPPDATA']){
    if(process.env[key])env[key]=process.env[key]
  }
  const child=fork(fileURLToPath(new URL('./inference.js',import.meta.url)),[],{
    serialization:'advanced',execArgv:[],env,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']
  })
  try{
    const message=await waitFor(child,signal,['isolate','sing'].includes(kind)?420000:240000,{kind,samples,models,options})
    return message.result
  }finally{
    if(child.connected)child.disconnect()
    if(child.exitCode==null&&!child.killed)child.kill()
  }
}
export async function dictation(input,config,signal){
  const started=performance.now()
  const opts=validate({mode:'speech',language:input.language??'auto',asr:'sensevoice',speakers:1,seconds:360})
  assert(input.audio instanceof Uint8Array&&input.audio.length>44&&input.audio.length<=cap,'听写需要有效的 WAV 录音。')
  const models=await available(modelOptions(config).root,['sensevoice','vad'],signal)
  assert(models.sensevoice&&models.vad&&runtimes().speech,'本地语音模型或运行库未就绪，请先在耳蜗面板安装语音包。')
  // DSH owns the input byte array. Transfer a private copy only.
  const source={file:'dictation.wav',data:new Uint8Array(input.audio)}
  const audio=await baseRun(source,{...opts,dictation:true,needSamples:true},signal)
  const {rows}=await job('speech',audio.samples,models,{...opts,dictation:true},signal)
  const text=rows.map(row=>row.text).filter(Boolean).join(' ')
  return {text,audioSeconds:audio.duration,inferenceSeconds:(performance.now()-started)/1000}
}
// A separator leaves traces of instruments. Require corroboration from the
// mixture or the vocal estimate before decoding a window as sung words.
export function evidence(raw,vocal,scene,isolated){
  const windows=scene.length?scene:Array.from({length:Math.ceil(raw.length/80000)},(_,i)=>({
    start:i*5,end:Math.min((i+1)*5,raw.length/16000)
  }))
  return windows.map(({start,end,voice},i)=>{
    const lo=Math.round(start*16000),hi=Math.round(end*16000)
    const ratio=vocal?rms(vocal.subarray(lo,hi))/Math.max(.0001,rms(raw.subarray(lo,hi))):0
    const other=isolated[i]??{},here=scene[i]??{}
    const likely=Math.max(voice??0,other.voice??0)
    const song=Math.max(here.singing??0,other.singing??0)
    const group=Math.max(here.ensemble??0,other.ensemble??0)
    // Opera is also a genre. Require acoustic support before ASR.
    const ensemble=group>=.07&&(likely>=.03||ratio>=.13)
    const sung=song>=.075||ensemble||song>=.035&&ratio>=.16
    const allowed=scene.length?likely>=.075||sung:!vocal||ratio>=.34
    return {start,end,allowed,sung,ensemble,strength:Math.max(likely,ensemble?group:0)}
  })
}
export async function localRun(source,options,signal,config={}){
  signal?.throwIfAborted()
  const {mode='music'}=options
  if(mode==='music')return baseRun(source,options,signal)
  const voice=mode!=='environment',environment=['all','environment'].includes(mode)
  const song=mode==='song'||mode==='all'
  const ids=[]
  if(voice){
    ids.push('vad',...(options.asr==='auto'?engines.slice(1).filter(id=>song||id!=='kiki'):[options.asr]))
    if(options.speakers!==1)ids.push('diarization','embedding')
    if(song)ids.push('demucs')
  }
  if(environment||song)ids.push('ast')
  const models=await available(modelOptions(config).root,ids,signal)
  const native=runtimes()
  const lyrics=!!(song&&models.kiki&&native.cpu)
  const fallback=options.asr!=='kiki'&&voice&&!!models.vad&&native.speech
  const listen=lyrics||fallback
  const initial=[]
  if(options.asr==='kiki'&&!lyrics)initial.push('逐句唱词模型不可用。请安装逐句唱词增强，并使用 Windows 或 Linux x64 CPU 运行库。')
  if(voice&&!lyrics&&options.asr!=='kiki'){
    if(!native.speech)initial.push('未找到本机 sherpa-onnx 运行库，跳过语音。请检查可选依赖与平台。')
    if(!models.vad)initial.push('语音检测不可用。请在耳蜗面板安装 '+(mode==='song'?'歌曲或逐句唱词增强':'语音')+' 包。')
  }
  if(environment&&!models.ast)initial.push('环境声模型未安装或校验失败，请安装 environment 包。')
  if(song&&listen&&!lyrics&&!models.demucs)initial.push('未安装分离模型，请安装 demucs。当前直接听写混音，伴奏可能干扰。')
  if(song&&listen&&!models.ast)initial.push('缺少 AST 人声复核，乐器误听风险较高。建议安装 ast。')
  // Keep up with live playback. A recent clip requested separately can
  // still use the full stereo separator and second opinion.
  const realtime=options.source==='live'&&options.collect
  const needSeparation=!!(song&&listen&&models.demucs&&!realtime&&(!lyrics||options.detail==='full'))
  if(realtime&&song&&listen&&!lyrics)initial.push('连续跟听优先保证采集进度，直接从混音听写。可对最近片段单独做增强复听。')
  const readReferences=references(source.referenceText,options)
  const boundary={rows:source.previous??[]}
  // Live singing cannot block the next musical window indefinitely. If a
  // slow recognizer consumes its margin, keep this core's existing frames.
  const deadline=realtime&&song&&options.semanticBudget?AbortSignal.timeout(options.semanticBudget):null
  const task=deadline?AbortSignal.any(signal?[deadline,signal]:[deadline]):signal
  const result=await baseRun(source,{...options,lyrics,needSamples:listen||!!models.ast,needSeparation},signal,async base=>{
    const opts={...options,start:base.start}
    try{
      task?.throwIfAborted()
      return await analyzePart(base,opts,task,{models,environment,song,listen,lyrics,fallback,needSeparation,
        initial,boundary,...readReferences(base)})
    }catch(error){
      signal?.throwIfAborted()
      if(!deadline?.aborted)throw error
      return report({options:opts,segments:base.segments,
        notes:['本段人声分析未跟上播放，仅保留音乐听感，未听写人声。']})
    }
  })
  if(realtime&&lyrics)result.crossing=boundary.rows
  return result
}
async function analyzePart(base,options,signal,state){
  const {models,environment,song,listen,lyrics,fallback,needSeparation,initial,reference,empty}=state
  const {mode}=options,notes=[...initial]
  let {mix,samples,segments,duration,quiet,side}=base
  if(empty)notes.push('选区内没有可用的 LRC 时间行。')
  let scene=[],speech={},split=false
  if(quiet)notes.push('该选区近静音，已跳过人声及环境声推理。')
  if(!quiet&&models.ast){
    try{scene=(await job('environment',samples,models,options,signal)).windows}
    catch{signal?.throwIfAborted();notes.push('声景分析未完成，请检查运行库或缩短选区。')}
  }
  const onlySpeech=mode==='all'&&scene.length>0&&scene.every(w=>w.quiet||(
    w.events.some(e=>e.name==='Speech'&&e.score>.5)&&
    !w.events.some(e=>e.name==='Music'||e.name==='Singing')))
  if(onlySpeech){
    segments=[]
    notes.push('选区以说话声为主。忽略图或符号的情绪配色，仅参考起伏。')
  }
  const raw=samples
  let vocalSide=needSeparation?undefined:side
  if(!quiet&&needSeparation&&!onlySpeech){
    try{
      const result=await job('isolate',mix,models,{...options,side},signal)
      vocalSide=result.side
      split=true
      samples=result.samples
      if(result.fraction<.018){
        if(lyrics||scene.some(s=>s.singing>=.1||s.ensemble>=.12&&s.voice>.03)){
          samples=raw
          split=false
          vocalSide=side?resample(side,44100,16000):undefined
          notes.push('分离结果偏弱，改用原混音复核。')
        }else{
          samples=null
          notes.push('分离后人声很弱，已跳过听写。')
        }
      }
    }catch{signal?.throwIfAborted();notes.push('分离失败，改用原混音。请检查可用内存或缩短选区。')}
  }
  mix=null
  let support
  if(!quiet&&listen&&samples&&song&&!onlySpeech){
    let isolated=[]
    if(split&&scene.some(s=>!s.quiet&&s.voice<.075)){
      try{isolated=(await job('environment',samples,models,options,signal)).windows}
      catch{signal?.throwIfAborted();notes.push('未完成分离后的人声复核。')}
    }
    support=evidence(raw,split?samples:null,scene,isolated)
    if(support.every(s=>!s.allowed)){
      samples=null
      notes.push('没有足够的人声证据，已跳过听写。弱声、合唱可能漏检。')
    }else if(support.some(s=>!s.allowed))notes.push('已跳过缺少人声证据的片段。')
  }
  if(!quiet&&lyrics&&samples&&!onlySpeech){
    try{
      speech=await job('sing',raw,models,{duration,language:options.language,evidence:support,
        before:base.before,after:base.after,alternate:split?samples:null},signal)
      if(options.speakers>=2)notes.push('逐句唱词模式不支持指定人数，未按人数拆分。')
      if(!speech.rows.length&&fallback&&support?.some(s=>s.allowed)&&!options.collect)
        notes.push('逐句模型未辨清，尝试用常规听写器复听。')
      else samples=null
    }catch{
      signal?.throwIfAborted()
      notes.push('逐句唱词未完成，请检查可用内存和模型目录写入权限。'+(fallback?'尝试常规听写。':''))
    }
    if(speech.notes)notes.push(...speech.notes)
  }
  if(onlySpeech&&!fallback&&lyrics)notes.push('该段以语音为主，逐句唱词模式已跳过。请使用语音包。')
  if(!quiet&&fallback&&samples){
    const recognition={...options,split,evidence:support,
      ...(song&&!onlySpeech?{mode:'song',raw:split?raw:undefined,side:vocalSide}:{}),
      ...(onlySpeech?{mode:'speech'}:{})}
    try{
      speech=await job('speech',samples,models,recognition,signal)
    }catch{
      signal?.throwIfAborted()
      if(options.speakers!==1&&models.diarization&&models.embedding){
        try{speech=await job('speech',samples,models,{...recognition,speakers:1},signal)
          notes.push('已停用分人后重试。')}catch{signal?.throwIfAborted()}
      }
      if(!speech.rows)notes.push('人声处理未完成，请检查本地运行库或分段重试。未补写内容。')
    }
    if(speech.notes)notes.push(...speech.notes)
  }
  signal?.throwIfAborted()
  if(speech.asr==='Echora Kiki'){
    const joined=joinBoundary(state.boundary.rows,speech.rows,options.start,duration)
    state.boundary.rows=joined.next
    speech.rows=joined.rows
    if(joined.duplicates)notes.push('本段与上一段边界的重复听写已合并。')
    if(joined.alternatives)notes.push('本段开头与上一段的听写时间重叠，已标为同期备选。无法确认是否来自不同声部。')
  }else state.boundary.rows=[]
  return report({...speech,options,notes,scene:environment?scene:[],reference,segments,split})
}
