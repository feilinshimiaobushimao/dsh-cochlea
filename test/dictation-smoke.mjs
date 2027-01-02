import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {resolve,join} from 'node:path'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import * as plugin from '../index.js'
const [dir,file]=process.argv.slice(2)
if(!dir||!file)throw new Error('Usage: node test/dictation-smoke.mjs <full DSH directory> <speech.wav>')
const host=createRequire(join(resolve(dir),'package.json'))
const load=id=>import(pathToFileURL(host.resolve('@deepseek-ai/'+id)))
const [{Context},{default:Speech}]=await Promise.all([load('cordis'),load('dsh-experimental-speech-to-text')])
const ctx=new Context()
const audio=new Uint8Array(await readFile(file)),before=audio.slice()
try{
 ctx.provide('tools',{register(){}})
 const service=ctx.plugin(Speech,{defaultProvider:'auto',autoOrder:['host-default'],language:'auto'})
 await service
 const registry=ctx.get('speechToText')
 const base=registry.snapshot().selection
 const mount=ctx.plugin(plugin,{offline:true,modelDir:process.env.DSH_COCHLEA_MODELS})
 await mount
 const get=()=>registry.snapshot().providers.find(p=>p.id==='cochlea-local')
 assert.equal(get()?.location,'host-local')
 assert.deepEqual(registry.snapshot().selection,base)
 registry.prepare('cochlea-local')
 const start=Date.now()
 while(Date.now()-start<50000&&!['failed','ready'].includes(get().preparation.phase)){
   await new Promise(r=>setTimeout(r,50))
 }
 assert.equal(get().preparation.phase,'ready',get().preparation.message)
 const spec=registry.resolve({providerId:'cochlea-local',audio,language:'zh'})
 const out=await registry.transcribe(spec,new AbortController().signal)
 assert(out.text.length>0)
 assert.deepEqual(audio,before)
 assert(out.audioSeconds>0&&out.inferenceSeconds>0)
 assert.deepEqual(registry.snapshot().selection,base)
 await mount.dispose()
 assert(!get())
 console.log('PASS',dir,'voice input',out.text.length,'chars',out.audioSeconds,'seconds. Selection preserved.')
}finally{await ctx.fiber.dispose()}
