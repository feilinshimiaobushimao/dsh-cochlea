import {available,install,options,onInstalled,runtimes} from './models.js'
import {service} from './compat.js'
import {dictation} from './pipeline.js'
import {assert} from './audio.js'

// Optional DSH voice-input integration. Selection and recording stay with DSH.
// This provider returns a plain transcript only. It never submits an agent turn.
export function createProvider(config={},recognize=dictation){
  const settings=options(config),listeners=new Set(),life=new AbortController()
  const sources=settings.offline?[]:config.mirror||process.env.DSH_COCHLEA_MIRROR?
    [settings.mirror]:['huggingface.co','hf-mirror.com']
  let state={phase:'unprepared'},task,abort,inference
  function publish(next){
    if(life.signal.aborted)return
    state=next
    for(const cb of listeners)try{cb()}catch{}
  }
  async function ready(signal){
    const models=await available(settings.root,['vad','sensevoice'],signal)
    return !!(models.vad&&models.sensevoice&&runtimes().speech)
  }
  const check=async()=>{
    try{if(await ready(life.signal)&&!task)publish({phase:'ready'})}catch{}
  }
  const unwatch=onInstalled((root,ids)=>{
    if(root===settings.root&&ids.some(id=>id==='sensevoice'||id==='vad'))void check()
  })
  const preparation={
    snapshot:()=>({...state}),
    subscribe(callback){listeners.add(callback);return ()=>listeners.delete(callback)},
    prepare({downloadSource}={}){
      life.signal.throwIfAborted()
      assert(downloadSource===undefined||sources.includes(downloadSource),'模型来源不可用。')
      if(task)return
      abort=new AbortController()
      const signal=AbortSignal.any([life.signal,abort.signal])
      publish({phase:'checking',startedAt:Date.now()})
      task=(async()=>{
        try{
          assert(runtimes().speech,'当前平台缺少 sherpa-onnx 语音运行库。')
          if(!await ready(signal)){
            await install('speech',{...config,mirror:downloadSource??settings.mirror},signal,p=>{
              publish({phase:'downloading',resource:p.id,completedBytes:p.done,totalBytes:p.total})
            })
          }
          signal.throwIfAborted()
          assert(await ready(signal),'语音资源校验未通过。')
          publish({phase:'ready'})
        }catch(e){
          publish(signal.aborted?{phase:'cancelled'}:{phase:'failed',message:/^[\u4e00-\u9fff]/.test(e.message)?e.message:'本地语音模型准备失败。'})
        }finally{task=null;abort=null}
      })()
    },
    async cancel(){
      if(!task)return
      publish({phase:'cancelling',startedAt:Date.now()})
      abort.abort()
      await task
    }
  }
  const provider={
    info:{id:'cochlea-local',name:'耳蜗 · 本地语音',location:'host-local',languages:['auto','zh','en','ja','ko','yue'],
      ...(sources.length?{downloadSources:sources}:{})},
    preparation,
    async transcribe(input,signal){
      const combined=signal?AbortSignal.any([life.signal,signal]):life.signal
      combined.throwIfAborted()
      assert(!inference,'耳蜗正在听写，请稍后重试。')
      inference=recognize(input,config,combined)
      try{return await inference}finally{inference=null}
    }
  }
  void check()
  return {provider,async dispose(){
    unwatch()
    life.abort(new Error('语音输入已卸载。'))
    listeners.clear()
    await Promise.allSettled([task,inference])
  }}
}
export function registerDictation(ctx,config){
  if(config.speechInput===false)return
  const registry=service(ctx,'speechToText')
  if(typeof registry?.register!=='function'||typeof registry?.transcribe!=='function')return
  let handle
  try{
    handle=createProvider(config)
    const unregister=registry.register(handle.provider)
    const cleanup=async()=>{
      await handle.dispose()
      if(typeof unregister==='function')await unregister()
    }
    if(typeof ctx.effect==='function')ctx.effect(()=>cleanup)
    else if(typeof ctx.on==='function')ctx.on('dispose',cleanup)
  }catch{
    void handle?.dispose()
    ctx.logger?.warn?.('可选的耳蜗听写服务未能注册，聆听工具仍可用。')
  }
}
