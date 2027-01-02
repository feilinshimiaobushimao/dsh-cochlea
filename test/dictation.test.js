import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createProvider,registerDictation} from '../dictation.js'
import {setTimeout as pause} from 'node:timers/promises'

async function safeConfig(t){
  const modelDir=await mkdtemp(join(tmpdir(),'cochlea-voice-'))
  t.after(()=>rm(modelDir,{recursive:true,force:true}))
  return {modelDir,offline:true}
}
test('offline preparation reports a missing pack locally and never offers a download',async t=>{
  const handle=createProvider(await safeConfig(t))
  t.after(()=>handle.dispose())
  const {preparation:p,info}=handle.provider
  assert.equal(info.downloadSources,undefined)
  assert.throws(()=>p.prepare({downloadSource:'huggingface.co'}),/来源/)
  const phases=[]
  const unsubscribe=p.subscribe(()=>phases.push(p.snapshot().phase))
  p.prepare()
  for(let i=0;i<80&&p.snapshot().phase!=='failed';i++)await pause(10)
  assert.equal(p.snapshot().phase,'failed')
  assert.match(p.snapshot().message,/离线|运行库/)
  assert.deepEqual(phases,['checking','failed'])
  unsubscribe()
})
test('cancellation and disposal propagate to voice input without parallel inference',async t=>{
  const recognize=(_input,_config,signal)=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
  })
  const handle=createProvider(await safeConfig(t),recognize)
  t.after(()=>handle.dispose())
  const {provider:p}=handle
  const stop=new AbortController()
  const first=p.transcribe({},stop.signal)
  await assert.rejects(p.transcribe({}),/正在听写/)
  stop.abort(new Error('cancel-test'))
  await assert.rejects(first,/cancel-test/)
  await assert.rejects(p.transcribe({},stop.signal),/cancel-test/)
  const second=p.transcribe({})
  const done=assert.rejects(second,/卸载/)
  await handle.dispose()
  await done
  await assert.rejects(p.transcribe({}),/卸载/)
})
test('optional voice service tolerates absence and is removed on unload',async t=>{
  const config=await safeConfig(t)
  const registered=[]
  let dispose
  const ctx={effect:fn=>{dispose=fn()},speechToText:{
    register(provider){
      registered.push(provider.info.id)
      return ()=>{registered.splice(registered.indexOf(provider.info.id),1)}
    },
    transcribe(){}
  }}
  registerDictation({},config)
  registerDictation({get(){throw Error('not present')}},config)
  registerDictation(ctx,{...config,speechInput:false})
  assert.deepEqual(registered,[])
  registerDictation(ctx,config)
  assert.deepEqual(registered,['cochlea-local'])
  await dispose()
  assert.deepEqual(registered,[])
})
