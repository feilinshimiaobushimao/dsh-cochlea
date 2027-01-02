import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,link,unlink,rmdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {apply,tool,localRun} from '../index.js'
import {latestUpload,canSee,readSource} from '../compat.js'
import {validate,cap} from '../audio.js'

const bytes=new Uint8Array(84).fill(10)
const ref={name:'一 段.wav',bytes:bytes.length,attachmentId:'local-test'}
const upload=attachment=>({type:'file',attachment})
const message=(...content)=>({role:'user',content})
const session=(...items)=>({session:{deriveMessages:()=>items,requestHeader:()=>({config:{provider:'p',model:'m'}})}})
const exec={agent:session(message(upload(ref))),signal:new AbortController().signal}
const img={attachmentId:'test-png',bytes:113,mediaType:'image/png'}
function fixture(inputModalities=['text']) {
  return {
    llm:{resolveModelInfo:async(p,m)=>{assert.equal(p,'p');assert.equal(m,'m');return {inputModalities}}},
    attachments:{
      async *readFileStream(r){assert.equal(r,ref);yield bytes.slice(0,18);yield bytes.slice(18)},
      async saveImages([item]){assert.equal(item.mediaType,'image/png');return [img]}
    }
  }
}
const run=async(source,{image})=>{
  assert.deepEqual(source.data,bytes)
  return {symbols:'⟦ 🟦~~ 🟥!!! ⟧',png:image?new Uint8Array(113):null,duration:6.253}
}

test('music timing is opt-in, uses actual audio duration, and matches symbolic line breaks',async()=>{
  const {musicScale,pulses}=await import('../sense.js')
  const frames=Array.from({length:360},()=>({level:.01,hit:0}))
  const scale=musicScale(frames,10,36,false,false)
  assert.match(scale,/10s–46s/)
  assert.match(scale,/第1行约 10s–22s.*第2行约 22s–34s.*第3行约 34s–46s/)
  assert.equal(scale.match(/第\d行/g).length,pulses(frames).split('\n').length)
  assert.doesNotMatch(musicScale(frames,0,36,true,true),/第\d行/)
  const samples=()=>({rate:16000,data:new Float32Array(4*16000)})
  const result=await localRun(samples(),{...validate({source:'live'}),start:13})
  assert.equal(result.notes,undefined)
  const full=await localRun(samples(),{...validate({source:'live',detail:'full'}),start:13})
  assert.equal(result.symbols,full.symbols)
  assert.match(full.notes,/共享中实际选区 13s–17s/)
  assert.doesNotMatch(full.notes,/听写|情绪|歌词/)
})
test('single registration without importing host packages',()=>{
  let registered
  apply({get:k=>k==='tools'?{register:v=>registered=v}:undefined})
  assert.equal(registered.name,'cochlea_listen')
  assert.equal(registered.parameters.additionalProperties,false)
  assert.throws(()=>apply({}),/tools.register/)
  assert.throws(()=>tool({},{channel:'raw'}))
})
test('arguments reject URLs, control characters, path traversal and bad durations',()=>{
  for(const file of ['D:\\x.wav','evil/other.mp3','../a.wav','http://m/a.wav','clip.exe','.wav','NUL.wav','COM3.mp3','s\n.wav','a:side.flac',5])assert.throws(()=>validate({file}))
  for(const bad of [{start:-1},{start:Infinity},{seconds:2},{seconds:Infinity},{seconds:NaN},{gain:5},{channel:'raw'},{rhythm:1},[]])assert.throws(()=>validate(bad))
  assert.equal(validate({file:'试 音.MP3'}).seconds,undefined)
  assert.equal(validate({start:7201,seconds:3601}).seconds,3601)
  assert.equal(validate({start:3600,seconds:360}).seconds,360)
})
test('implicit attachment only refers to the latest user message',()=>{
  const agent=session(message(upload(ref)),message({type:'text',text:'new'}))
  assert.equal(latestUpload(agent),undefined)
  assert.equal(latestUpload(agent,ref.name),ref)
  assert.equal(latestUpload(session(message(upload(ref)),{role:'assistant',content:[upload({...ref,name:'no.mp3'})]})),ref)
  assert.equal(latestUpload(session(message(upload({...ref,name:'x.pdf'})))),undefined)
  assert.throws(()=>latestUpload(session(message(upload(ref),upload(ref)))),/多段/)
  assert.throws(()=>latestUpload(session(message(upload(ref),upload(ref))),ref.name),/同名/)
})
test('size and truncated reads fail before inference',async()=>{
  const ctx=fixture()
  ctx.attachments.readFileStream=async function*(){yield bytes}
  const large=await readSource(ctx,{agent:session(message(upload({...ref,bytes:cap+1})))},{},{})
  assert.equal(large.data,undefined)
  await assert.rejects(async()=>{for await(const _ of large.stream()){}},/未读取完整/)
  ctx.attachments.readFileStream=async function*(){yield bytes.subarray(2)}
  await assert.rejects(readSource(ctx,exec,{},{}),/未读取完整/)
  ctx.attachments.readFileStream=async function*(){yield new Uint8Array(bytes.length+1)}
  await assert.rejects(readSource(ctx,exec,{},{}),/大小/)
  await assert.rejects(readSource({},exec,{},{}),/附件流/)
})
test('local inbox requires a regular file and can be disabled',async()=>{
  const root=await mkdtemp(join(tmpdir(),'cochlea-fixture-'))
  const file='sample.wav',src=join(root,file),alias=join(root,'alias.wav')
  await writeFile(src,bytes)
  try{
    const data=await readSource({},{},{inbox:root},validate({file}))
    assert.deepEqual(data.data,bytes)
    await assert.rejects(readSource({},{},{inbox:false},{file}),/上传/)
    await assert.rejects(readSource({},{},{inbox:'relative'},{file}),/绝对路径/)
    await link(src,alias)
    await assert.rejects(readSource({},{},{inbox:root},{file}),/普通文件/)
  }finally{
    await unlink(alias).catch(()=>{});await unlink(src);await rmdir(root)
  }
})
test('positive evidence required for images, no model allowlist',async()=>{
  const ctx=fixture(['image','text'])
  assert.equal(await canSee(ctx,exec),true)
  assert.equal(await canSee(fixture(),exec),false)
  assert.equal(await canSee({get:()=>{throw Error()}},exec),false)
  assert.equal(await canSee(ctx,{}),false)
  assert.equal(await canSee(ctx,{agent:{options:{model:'m',provider:'p'}}}),true)
  assert.equal(await canSee(ctx,{agent:{session:{requestContext:()=>({model:'m',provider:'p'})}}}),true)
  ctx.llm.resolveModelInfo=async()=>{throw new Error('future route')}
  assert.equal(await canSee(ctx,exec),false)
  ctx.llm.resolveModelInfo=async()=>({inputModalities:'image'})
  assert.equal(await canSee(ctx,exec),false)
})
test('native and programmatic image values contain no symbol side channel',async()=>{
  const d=tool(fixture(['image']),{},run)
  const result=await d.execute({start:2},exec)
  assert.equal(result.channel,'image')
  assert.equal(result.type,'image')
  assert.equal(result.end,8.253)
  assert.equal('symbols' in result,false)
  const content=d.output.render({},result)
  assert.deepEqual(content,[{type:'image',attachment:img}])
  const meta=d.output.presentationMeta({},result)
  assert.match(d.presentResult({},{content,meta}).title,/听感图.*2–8.253/)
})
test('legacy saveImage signature and storage failure fallback',async()=>{
  const ctx=fixture(['image'])
  delete ctx.attachments.saveImages
  ctx.attachments.saveImage=async()=>img
  const d=tool(ctx,{},run)
  assert.equal((await d.execute({},exec)).channel,'image')
  ctx.attachments.saveImage=async()=>({bad:true})
  assert.equal((await d.execute({},exec)).channel,'symbols')
  await assert.rejects(d.execute({channel:'image'},exec),/严格图片/)
})
test('symbol output has a separate human-facing limitations card',async()=>{
  const d=tool(fixture(),{},run)
  const value=await d.execute({},exec)
  assert.equal(value.channel,'symbols')
  assert(!('attachment' in value))
  const content=d.output.render({},value)
  const view=d.presentResult({},{content,isError:false})
  assert.match(view.title,/符号兼容模式/)
  assert.match(view.content[0].text,/文本 token/)
  assert.equal(content.length,1)
  assert.equal(content[0].text,'⟦ 🟦~~ 🟥!!! ⟧')
  assert.match(d.presentResult({},{isError:true}).title,/未能/)
})
test('strict images stop before reading files and a fixed mode cannot be overridden',async()=>{
  const ctx=fixture()
  let calls=0
  ctx.attachments.readFileStream=()=>{++calls;throw Error()}
  await assert.rejects(tool(ctx,{},run).execute({channel:'image'},exec),/严格图片/)
  await assert.rejects(tool(ctx,{channel:'symbols'},run).execute({channel:'image'},exec),/冲突/)
  assert.equal(calls,0)
  const other=tool(fixture(['image']),{},run)
  assert.equal((await other.execute({channel:'symbols'},exec)).channel,'symbols')
})
test('a second call cannot race an active worker, and a failure releases it',async()=>{
  let release
  const gate=new Promise(resolve=>release=resolve)
  const d=tool(fixture(),{},async(...args)=>{await gate;return run(...args)})
  const first=d.execute({},exec)
  await assert.rejects(d.execute({},exec),/等待/)
  release()
  assert.equal((await first).channel,'symbols')
  const failing=tool(fixture(),{},async()=>{throw Error('failed')})
  for(let i=0;i<2;i++)await assert.rejects(failing.execute({},exec),/failed/)
})
test('early cancellation and cancellation while running cooperate with DSH',async()=>{
  const c=new AbortController()
  c.abort(Error('cancelled'))
  await assert.rejects(tool(fixture(),{},run).execute({},{...exec,signal:c.signal}),/cancelled/)
  const other=new AbortController()
  const pending=localRun({file:'a.wav',data:bytes.slice()},{seconds:4,start:0},other.signal)
  other.abort(Error('stopped'))
  await assert.rejects(pending,/stopped/)
})
