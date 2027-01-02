import test from 'node:test'
import assert from 'node:assert/strict'
import {controller,Ring} from '../live.js'
import {tool} from '../index.js'
import {manualCommand} from '../manual.js'

function pcm(n,value=11000){
  const block=Buffer.alloc(n*2)
  for(let i=0;i<n;i++)block.writeInt16LE(value,2*i)
  return block
}
test('ring drops old samples, preserves absolute offsets, clears on stop',()=>{
  assert.throws(()=>new Ring(1234))
  const r=new Ring(16000,3)
  assert.throws(()=>r.snapshot(3),/不足/)
  r.push(pcm(32000,0))
  assert.throws(()=>r.snapshot(3),/静音/)
  assert.throws(()=>r.push(Buffer.alloc(1)))
  r.push(pcm(32000,16000))
  const a=r.snapshot(3)
  assert.equal(a.data.length,48000)
  assert.equal(a.start,1)
  assert.equal(a.data[0],0)
  assert.equal(a.data[16000],16000/32768)
  r.clear()
  assert(r.data.every(n=>!n))
  assert.equal(r.count,0)
})
async function client(url){
  const {origin,hash}=new URL(url)
  const post=(path,body={},extra={})=>fetch(origin+path,{
    method:'POST',headers:{Origin:origin,'x-cochlea':key,...extra},
    body:Buffer.isBuffer(body)?body:JSON.stringify(body)
  })
  let key=hash.slice(1)
  const response=await post('/pair')
  assert.equal(response.status,200)
  const result=await response.json()
  assert.equal((await post('/pair')).status,403)
  key=result.credential
  return {origin,post}
}
const a={session:{id:'A'}},b={session:{id:'B'}}
test('leaving a paused panel drops the history and allows immediate reopening',async t=>{
  const panels=controller({offline:true})
  t.after(()=>panels.dispose())
  const {post}=await client(await panels.open(a))
  const args={kind:'mic',rate:16000,confirm:true}
  const {epoch}=await (await post('/start',args)).json()
  assert.equal((await post('/pcm',pcm(32000),{'x-share':epoch})).status,200)
  await post('/pause',{}, {'x-share':epoch})
  assert(panels.describe(a).paused)
  assert.equal((await post('/leave')).status,200)
  assert(!panels.describe(a).active&&!panels.describe(a).paired)
  assert.equal((await post('/start',args)).status,403)
  assert.throws(()=>panels.snapshot(a,3),/共享/)
  await client(await panels.open(a))
  assert(panels.describe(a).paired&&!panels.describe(a).active)
})
test('one-time link, local-only origin, explicit source, bound agent, revocation and memory-only preview',async t=>{
  const panels=controller({offline:true})
  t.after(()=>panels.dispose())
  const fake=async (src,input)=>{
    assert.equal(src.rate,16000)
    assert.equal(src.data.length,48000)
    assert.equal(input.start,1)
    return {duration:3,png:new Uint8Array([5,4,3]),symbols:'⟦ 🟦○○ ⟧',notes:'本机片段'}
  }
  const definition=tool({},{},fake,panels)
  const cmd=manualCommand(definition,panels)
  const link=await cmd.handler({agent:a,rawInput:'--panel'})
  assert.equal(link.kind,'success')
  const url=link.text.match(/http:\/\/127\.0\.0\.1:\d+\/#[\w-]+/)[0]
  const {post,origin}=await client(url)
  const page=await fetch(origin)
  assert.equal(page.status,200)
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.match(await page.text(),/模型管理/)
  for(const path of ['/style.css','/app.js','/meter.js'])assert.equal((await fetch(origin+path)).status,200)
  assert.equal((await post('/start',{kind:'tab',rate:16000,confirm:false})).status,400)
  assert.equal((await post('/start',{}, {Origin:'https://example.invalid'})).status,403)
  assert.equal((await post('/pcm',pcm(12))).status,409)
  const {epoch}=await (await post('/start',{kind:'tab',rate:16000,confirm:true})).json()
  const h={'x-share':epoch}
  assert.equal((await post('/pcm',pcm(32000),h)).status,200)
  assert.equal((await post('/pcm',pcm(32000),h)).status,200)
  await assert.rejects(definition.execute({source:'live'},{agent:b}),/共享/)
  const opts={source:'live',seconds:3,mode:'speech'}
  const value=await definition.execute(opts,{agent:{session:{id:'A'}}})
  assert.equal(value.start,1)
  assert.equal(value.end,4)
  assert.equal(value.notes,'本机片段')
  assert(!JSON.stringify(value).includes('data:audio/'))
  assert.equal((await (await post('/preview',opts)).json()).png,'BQQD')
  assert.equal((await cmd.handler({rawInput:'--live --speech --seconds 3',agent:a})).kind,'success')
  const snapshot=panels.snapshot(a,3)
  await post('/stop',{},h)
  assert(snapshot.signal.aborted)
  assert.throws(()=>panels.snapshot(a,3),/共享/)
  assert.equal((await post('/pcm',pcm(20),h)).status,409)
  const disabled=await post('/install',{key:'vad'})
  assert.equal(disabled.status,200)
  assert.match((await (await post('/heartbeat')).json()).progress.error,/离线/)
  assert.equal((await cmd.handler({rawInput:'--stop',agent:a})).kind,'success')
  await assert.rejects(fetch(origin))
})
test('stopping a share aborts an in-flight tool even before analysis returns',async t=>{
  const panels=controller()
  t.after(()=>panels.dispose())
  let signal,trigger
  const started=new Promise(resolve=>trigger=resolve)
  const d=tool({},{},(_source,_options,s)=>{
    signal=s;trigger()
    return new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason),{once:true}))
  },panels)
  const {post}=await client(await panels.open(a))
  const {epoch}=await (await post('/start',{kind:'mic',rate:16000,confirm:true})).json()
  await post('/pcm',pcm(32000),{'x-share':epoch})
  const result=d.execute({source:'live'},{agent:a})
  await started
  panels.close(a)
  assert(signal.aborted)
  await assert.rejects(result,/停止/)
})
test('no fallback from live to inbox, config can disable live entirely',async t=>{
  const panels=controller({live:false})
  t.after(()=>panels.dispose())
  const {post}=await client(await panels.open(a))
  const res=await post('/start',{kind:'mic',rate:16000,confirm:true})
  assert.equal(res.status,400)
  await assert.rejects(panels.open(null),/标识/)
  await assert.rejects(tool({}).execute({source:'live',file:'item.wav'}),/共听/)
})
test('pausing freezes both channels, preserves recall and rejects late packets across a resume',async t=>{
  const panels=controller({offline:true})
  t.after(()=>panels.dispose())
  tool({},{},async src=>{
    assert(src.side&&src.side.every(v=>v===.25))
    return {duration:src.data.length/16000,frames:[{level:1,t:0,v:0,hit:0}],quiet:false}
  },panels)
  const {post}=await client(await panels.open(a))
  const args={kind:'tab',stereo:true,rate:16000,confirm:true,follow:'music'}
  const {epoch}=await (await post('/start',args)).json()
  const h={'x-share':epoch}
  const packet=Buffer.alloc(64000)
  for(let i=0;i<packet.length;i+=4){packet.writeInt16LE(16384,i);packet.writeInt16LE(8192,i+2)}
  for(let i=0;i<4;i++)assert.equal((await post('/pcm',packet,h)).status,200)
  assert.equal((await post('/pause')).status,409)
  assert.equal((await (await post('/pause',{},h)).json()).seconds,4)
  assert(panels.describe(a).paused)
  assert.equal((await post('/pcm',packet,h)).status,409)
  assert.equal(panels.describe(a).seconds,4)
  assert.equal((await panels.history(a,{})).duration,4)
  await assert.rejects(panels.history(b,{}),/连续跟听/)
  assert.equal((await post('/resume',{...args,kind:'mic'},h)).status,400)
  assert.equal((await post('/resume',{...args,confirm:false},h)).status,400)
  const next=await (await post('/resume',args,h)).json()
  const live={'x-share':next.epoch}
  assert.notEqual(next.epoch,epoch)
  assert.equal((await post('/pcm',packet,h)).status,409)
  assert.equal((await post('/pcm',packet,live)).status,200)
  await post('/stop',{},h)
  assert.equal((await panels.history(a,{})).duration,5)
  assert(!panels.describe(a).paused)
  await post('/pause',{},live)
  await post('/stop',{},live)
  assert.equal(panels.describe(a).seconds,0)
  await assert.rejects(panels.history(a,{}),/连续跟听/)
})
