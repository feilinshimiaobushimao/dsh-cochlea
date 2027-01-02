// Optional, offline. Supply a recording you have permission to analyze.
// Prints time ranges and counts only. No transcript or PCM is saved.
import assert from 'node:assert/strict'
import {basename,dirname,resolve} from 'node:path'
import {validate} from '../audio.js'
import {readSource} from '../compat.js'
import {localRun} from '../pipeline.js'
import {available,options,runtimes} from '../models.js'
import {pieces} from '../decode.js'
import {Ring} from '../live.js'
import {Follow} from '../follow.js'

const [file,mode='file',language='auto']=process.argv.slice(2)
assert(file&&['file','full','follow','preview'].includes(mode),
  'node test/vocals-smoke.mjs <authorized-recording> [file|full|follow|preview] [auto|en|zh|...]')
const cfg={inbox:dirname(resolve(file)),offline:true}
const asr='kiki'
const requested=validate({file:basename(file),mode:'song',asr,language,detail:mode==='full'?'full':'normal'})
const models=await available(options(cfg).root,['kiki','ast','demucs'])
assert(models.kiki&&models.ast&&runtimes().cpu,'Install the vocals pack and run on a supported x64 CPU host.')
if(mode==='full')assert(models.demucs,'Install demucs to compare isolated vocals.')
const stop=new AbortController()
process.once('SIGINT',()=>stop.abort())
const signal=stop.signal
const source=await readSource({},{signal},cfg,requested)
const started=performance.now()
async function run(){
  if(mode==='file'||mode==='full')return localRun(source,requested,signal,cfg)
  // Replay the same audio into a 90 s ring in small blocks. Await each
  // inference before advancing the fixture clock. Not a speed benchmark.
  const ring=new Ring(48000,90,true)
  const runLocal=(input,opts,abort)=>localRun(input,opts,abort,cfg)
  const follow=new Follow(ring,'song',signal,runLocal,()=>false,{asr,language})
  try{
    const bytes=source.data?.length??source.bytes
    const input=source.data?[source.data]:source.stream()
    for await(const {samples,side} of pieces(input,{file:requested.file,bytes,stereo:true})){
      for(let i=0;i<samples.length;i+=8192){
        const n=Math.min(8192,samples.length-i)
        const b=Buffer.alloc(n*4)
        for(let j=0;j<n;j++){
          const pcm=v=>Math.round(Math.max(-1,Math.min(1,v))*32767)
          b.writeInt16LE(pcm(samples[i+j]),j*4)
          b.writeInt16LE(pcm(side?.[i+j]??0),j*4+2)
        }
        ring.push(b)
        if(mode==='follow'){
          follow.pump()
          if(follow.pending)await follow.pending
        }
      }
    }
    if(mode==='preview'){
      const snapshot=ring.snapshot(90)
      return await runLocal(snapshot,{...validate({mode:'song',source:'live',asr,language,seconds:90}),
        start:snapshot.start},signal)
    }
    const result=await follow.read({detail:'full'})
    assert(!follow.status().gap)
    assert(Math.abs(result.duration-ring.count/ring.rate)<.001)
    return result
  }finally{ring.clear()}
}
try{
  const r=await run()
  assert(r.symbols&&r.duration>0)
  assert(!r.notes.includes('未完成')&&!r.notes.includes('缺口'),'inference incomplete')
  const lines=r.notes.split('\n').filter(x=>x.startsWith('[')&&x.includes('听写 "'))
  const spans=lines.map(l=>l.match(/^\[([\d.]+)s–([\d.]+)s\]/)?.slice(1).map(Number))
  assert(spans.every(pair=>pair&&pair[0]>=r.start-.01&&pair[1]<=r.start+r.duration+.01&&pair[0]<pair[1]))
  console.log(JSON.stringify({mode,duration:r.duration,start:r.start,parts:r.parts,
    elapsed:(performance.now()-started)/1000,rows:spans.length,spans,
    alternatives:r.notes.split('\n').filter(x=>x.startsWith('[')&&x.includes('同期备选 "')).length,
    uncertain:lines.filter(x=>/待核|低可信/.test(x)).length}))
}finally{stop.abort()}
