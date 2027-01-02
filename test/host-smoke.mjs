// Usage: node test/host-smoke.mjs <directory containing the DSH node_modules>
// Loads the installed host modules, without starting a provider or using the live profile.
import assert from 'node:assert/strict'
import {mkdtemp,realpath,rm,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join,dirname,basename} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import * as plugin from '../index.js'

if(!process.argv[2])throw Error('Usage: node test/host-smoke.mjs <DSH module root>')
const base=resolve(process.argv[2])
const requireFromHost=createRequire(join(base,'package.json'))
function resolveHost(name){
  try{return requireFromHost.resolve('@deepseek-ai/'+name)}
  catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error}
}
function load(name,other){
  const file=resolveHost(name)??(other&&resolveHost(other))
  if(!file)throw Error('Missing host API: '+name)
  return import(pathToFileURL(file))
}
const [cordis,t,root,attachment]=await Promise.all([
  load('cordis'),load('dsh-tools'),load('dsh-tool-registry-native','dsh-tool-executor-native'),load('dsh-attachment-local')
])
const command=resolveHost('dsh-commands')?await load('dsh-commands'):null
const parent=await realpath(tmpdir())
const home=await mkdtemp(join(parent,'dsh-cochlea-test-'))
const ctx=new cordis.Context()
const data=Buffer.alloc(44+3*8000*2)
data.write('RIFF'); data.writeUInt32LE(data.length-8,4); data.write('WAVEfmt ',8);data.writeUInt32LE(16,16)
data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28)
data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40)
let seed=902
for(let i=44;i<data.length;i+=2){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  data.writeInt16LE(Math.floor((seed/2**32-.5)*16000),i)
}
let vision=false
ctx.provide('llm',{resolveModelInfo:async()=>({inputModalities:vision?['text','image']:['text']})})
ctx.provide('systemPrompt',{tools(){},section(){return ()=>{}}})
try{
  await ctx.plugin(t.default)
  await ctx.plugin(root)
  await ctx.plugin(attachment.default,{dshHome:home})
  if(command)await ctx.plugin(command.default)
  const mount=ctx.plugin(plugin,{inbox:false,modelDir:join(home,'missing'),offline:true})
  await mount
  const def=ctx.tools.get('cochlea_listen')
  assert(def,'Registration failed')
  const ref=await ctx.attachments.saveFile({name:'诊断.wav',data})
  const agent={options:{provider:'fixture',model:'fixture'},session:{
    requestHeader:()=>({config:{provider:'fixture',model:'fixture'}}),
    append(){return {seq:1}},
    deriveMessages:()=>[{role:'user',content:[{type:'file',attachment:ref}]}]
  }}
  async function run(args){
    const {results}=await ctx.tools.execute({signal:new AbortController().signal,agent,
      calls:[{id:'c1',type:'tool-call',name:def.name,arguments:JSON.stringify(args)}]})
    return results[0].result??results[0]
  }
  const tx=await run({})
  assert.equal(tx.content[0].type,'text')
  assert.match(tx.content[0].text,/^⟦ .* ⟧$/u)
  assert.doesNotMatch(tx.content[0].text,/[\p{Letter}\p{Number}]/u)
  assert.match(def.presentResult({},tx).title,/符号兼容/)
  assert((await run({channel:'image'})).isError)
  vision=true
  const output=await run({seconds:3})
  assert.equal(output.content.length,1)
  const block=output.content[0]
  assert.equal(block.type,'image')
  const pic=await ctx.attachments.readImage(block.attachment)
  assert.deepEqual([...pic.data.slice(0,8)],[137,80,78,71,13,10,26,10])
  assert.equal(block.attachment.width,1200)
  const mix=await run({mode:'speech'})
  assert.deepEqual(mix.content.map(item=>item.type),['image','text'])
  assert.match(mix.content[1].text,/语音/)
  const speech=await run({mode:'all',channel:'symbols'})
  assert.deepEqual(speech.content.map(item=>item.type),['text','text'])
  assert.match(speech.content[1].text,/环境声模型/)
  assert((await run({source:'live'})).isError)
  assert((await run({file:'../other.wav'})).isError)
  let openOrigin
  if(command){
    assert(ctx.commands.find(agent,'cochlea'))
    const clear=ctx.commands.registerFileReceiptResolver((_a,id)=>id==='test'?ref:undefined)
    try{
      const out=await ctx.commands.execute(agent,'/cochlea',[{type:'file',receiptId:'test'}],new AbortController().signal)
      assert.equal(out.result.kind,'success',out.result.text)
      assert(out.result.text.includes(tx.content[0].text))
      assert.match(out.result.text,/文本 token/)
      const option=async arg=>(await ctx.commands.execute(agent,'/cochlea '+arg,[],new AbortController().signal)).result
      assert.match((await option('--status')).text,/内置音乐/)
      const panel=await option('--panel')
      assert.equal(panel.kind,'success',panel.text)
      assert.match(panel.text,/127\.0\.0\.1/)
      assert.equal((await option('--stop')).kind,'success')
      const reopened=await option('--panel')
      openOrigin=reopened.text.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
      assert(openOrigin)
      const response=await fetch(openOrigin,{signal:AbortSignal.timeout(3000)})
      assert.equal(response.status,200)
      assert.match(await response.text(),/耳蜗/)
    }finally{clear()}
  }
  await mount.dispose()
  assert(!ctx.tools.get('cochlea_listen'))
  if(command){
    assert(!ctx.commands.find(agent,'cochlea'))
    await assert.rejects(fetch(openOrigin,{signal:AbortSignal.timeout(3000)}))
  }
  console.log('PASS',basename(base),'native / image / symbols / semantic / bounds / unload',command?'/ command / panel':'(command service absent)')
}finally{
  await ctx.fiber.dispose()
  const dir=await realpath(home)
  if(dirname(dir)===parent && basename(dir).startsWith('dsh-cochlea-test-') && !(await lstat(home)).isSymbolicLink()){
    await rm(dir,{recursive:true,maxRetries:2})
  }
}
