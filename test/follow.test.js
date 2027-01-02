import test from 'node:test'
import assert from 'node:assert/strict'
import {Follow} from '../follow.js'
import {Ring} from '../live.js'
import {validate} from '../audio.js'
import {parseCommand} from '../manual.js'

const frame={level:.55,hit:.1,brightness:.32,v:.22,a:.3,t:-.2,soft:.28,
  nostalgia:0,shade:0,power:0,light:.5,play:0,novelty:0}
function fixture(mode='music',run){
  const ring=new Ring(16000),stop=new AbortController(),calls=[]
  const block=Buffer.alloc(32000,20)
  const feed=seconds=>{for(let s=0;s<seconds;s++)ring.push(block)}
  const follow=new Follow(ring,mode,stop.signal,run??(async(src,opts)=>{
    const duration=src.data.length/src.rate
    calls.push([src.start,duration])
    assert(opts.collect)
    return {frames:Array.from({length:duration*10},()=>frame),quiet:false,
      notes:mode!=='music'?'听写测试 '+src.start+'s':undefined}
  }))
  return {ring,follow,feed,calls,stop}
}
test('24 s batches do not retain raw audio, recall covers past 90 s and preserves the origin after six minutes',async()=>{
  const {ring,follow,feed,calls,stop}=fixture()
  for(let i=0;i<17;i++){
    feed(24);follow.pump()
    await follow.pending
  }
  assert.equal(calls.length,17)
  assert.equal(ring.data.length/16000,90)
  assert.equal(follow.parts.length,17)
  assert(!follow.parts.some(p=>p.data||p.samples||p.png))
  assert.equal(follow.status().start,0)
  assert.equal(follow.status().end,408)
  const result=await follow.read({image:true})
  assert.equal(result.duration,408)
  assert.equal(result.notes,undefined)
  const timed=await follow.read({image:false,detail:'full'})
  assert.match(timed.notes,/0s–408s/)
  assert.equal(timed.symbols,result.symbols)
  assert.match(timed.notes,/第1行/)
  assert.match(result.symbols,/⟦/)
  assert.equal(result.png[0],137)
  stop.abort()
  assert.equal(follow.parts.length,0)
  await assert.rejects(follow.read({image:false}),/abort/i)
})
test('semantic follow appends only unseen tail, keeps time order and flags discontinuities',async()=>{
  const {follow,feed,calls}=fixture('speech')
  feed(30)
  follow.pump()
  const first=await follow.read({})
  assert.deepEqual(calls,[[0,24],[24,6]])
  assert.match(first.notes,/听写测试 0s[\s\S]+听写测试 24s/)
  assert.equal(first.duration,30)
  await follow.read({})
  assert.equal(calls.length,2)
  feed(100)
  const r=await follow.read({})
  assert.equal(r.start,0)
  assert.equal(r.duration,130)
  assert.match(r.notes,/延迟/)
  assert.match(r.notes,/听写测试 0s/)
  assert.match(r.notes,/30s–40s/)
})
test('in-flight continuous analysis cannot revive cleared session data',async()=>{
  let done
  const gate=new Promise(resolve=>{done=resolve})
  const {stop,feed,follow}=fixture('music',()=>gate)
  feed(24)
  follow.pump()
  const wait=follow.read({})
  stop.abort()
  done({frames:[frame]})
  await assert.rejects(wait,/abort/i)
  assert.equal(follow.parts.length,0)
})
test('follow is explicit, rejects file and range options, and never bypasses session checks',()=>{
  assert.equal(validate(parseCommand('--follow')).source,'follow')
  for(const args of [{start:1},{seconds:15},{file:'voice.wav'},{reference:true}]){
    assert.throws(()=>validate({source:'follow',...args}))
  }
})
test('online singing includes bounded context while 425 s of playback appear exactly once',async()=>{
  const calls=[]
  const {follow,feed}=fixture('song',async (src,opts)=>{
    const length=src.data.length/src.rate
    const prev=(src.before?.length??0)/src.rate,next=(src.after?.length??0)/src.rate
    assert(prev+length+next<=60)
    assert.equal(opts.mode,'song')
    if(next)assert(opts.semanticBudget<=65000&&opts.semanticBudget>0)
    else assert.equal(opts.semanticBudget,undefined)
    calls.push([src.start,length,prev,next])
    return {frames:Array(10*length).fill(frame),notes:'人声片段 '+src.start+'s',quiet:false}
  })
  for(let i=0;i<425;i++){
    feed(1);follow.pump()
    if(follow.pending)await follow.pending
  }
  assert.deepEqual(calls[0],[0,48,0,6])
  assert.deepEqual(calls[2],[96,48,6,6])
  assert.equal(follow.status().tail,41)
  const review=await follow.read({detail:'full'})
  assert.deepEqual(calls.at(-1),[384,41,6,0])
  assert.equal(review.duration,425)
  assert.equal(follow.status().tail,0)
  assert(!follow.status().gap)
  assert.match(review.notes,/人声片段 0s[\s\S]+人声片段 384s/)
})
test('a slow background singing pass prioritizes musical continuity and discloses skipped words',async()=>{
  const {follow,feed}=fixture('all',async(src,opts)=>{
    assert.equal(opts.mode,src.start?'all':'music')
    return {frames:[frame],quiet:false}
  })
  feed(80);follow.pump()
  await follow.pending
  const r=await follow.read({detail:'full'})
  assert.equal(r.duration,80)
  assert.match(r.notes,/未听写人声/)
  assert(!follow.gap)
})
