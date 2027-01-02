import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,mkdir,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {available,install,options,packs,components,catalog,receive,status} from '../models.js'
import {summary} from '../manual.js'
import {modelDispatcher,windowsProxy} from '../download.js'

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'cochlea-cache-test-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  return root
}
test('all selectable components are pinned by revision, size and SHA-256',()=>{
  for(const [key,files] of Object.entries(catalog)){
    assert(components(key).includes(key))
    assert(files.length)
    for(const f of files){
      assert.match(f.repo,/^[\w.-]+\/[\w.-]+$/)
      assert.match(f.name,/^((onnx|tokenizer)\/)?[\w.-]+\.(onnx|txt|json|safetensors)$/)
      assert.match(f.rev,/^[0-9a-f]{40}$/)
      assert.match(f.sha256,/^[0-9a-f]{64}$/)
      assert(f.size>0&&f.size<2*1024*1024*1024)
    }
  }
  for(const ids of Object.values(packs))for(const id of ids)assert(Object.hasOwn(catalog,id))
  for(const invalid of ['__proto__','toString','../vad','all/','https://example.org'])assert.throws(()=>components(invalid))
  assert.throws(()=>options({modelDir:'relative'}))
  assert.throws(()=>options({mirror:'localhost'}))
})
test('offline cache status does not contact the network or trust matching sizes',async t=>{
  const root=await fixture(t)
  const dir=join(root,'vad')
  await mkdir(dir)
  await writeFile(join(dir,'silero_vad.onnx'),Buffer.alloc(catalog.vad[0].size))
  assert.deepEqual(await available(root,['vad']),{})
  const cfg={modelDir:root,offline:true}
  const state=await status(cfg)
  assert(state.models.every(m=>!m.installed))
  assert(state.groups.find(g=>g.id==='song').bytes>300000000)
  assert.match(await summary(cfg),/离线/)
  await assert.rejects(install('vad',cfg),/离线/)
  await assert.rejects(install('https://example.invalid',{modelDir:root,offline:false}),/未知|离线/)
})
test('streamed files require the declared size and digest and never overwrite a partial file',async t=>{
  const root=await fixture(t),file=join(root,'part')
  const data=Buffer.from('local-test-fixture')
  const manifest={size:data.length,sha256:createHash('sha256').update(data).digest('hex')}
  const meter=[]
  await receive(new Response(data),manifest,file,undefined,n=>meter.push(n))
  assert.equal(meter.at(-1),data.length)
  assert.deepEqual(await readFile(file),data)
  await assert.rejects(receive(new Response(data),manifest,file),/EEXIST/)
  await assert.rejects(receive(new Response(data),{...manifest,sha256:'a'.repeat(64)},file+'-bad'),/校验/)
  await assert.rejects(receive(new Response(data),{...manifest,size:1},file+'-large'),/超过/)
  await assert.rejects(receive(new Response(data),{...manifest,size:99},file+'-short'),/校验/)
  await assert.rejects(receive(new Response('',{status:503}),manifest,file+'-error'),/站点/)
  await assert.rejects(stat(file+'-error'))
})
test('CPU runtime files match their recorded upstream digests',async()=>{
  const sums=await readFile(new URL('../assets/ort-cpu.sha256',import.meta.url),'utf8')
  const lines=sums.trim().split(/\r?\n/)
  assert(lines.length>=9)
  for(const line of lines){
    const [name,hash]=line.split(' ')
    const bytes=await readFile(new URL('../'+name,import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,name)
  }
})
test('download routing respects explicit settings and accepts only ordinary proxy addresses',async()=>{
  assert.equal(windowsProxy('localhost:7890'),'http://localhost:7890/')
  assert.equal(windowsProxy('http=one:80;https=two:8008;ftp=three:21'),'http://two:8008/')
  assert.equal(windowsProxy('https://proxy.lan:443'),'https://proxy.lan/')
  for(const bad of ['','http=one:80','socks5://one:1080','https://one:3000/path','user:pwd@one:80','x:0','x:80976'])
    assert.equal(windowsProxy(bad),undefined)
  const unexpected=()=>assert.fail('must not inspect Windows preferences')
  assert.equal(await modelDispatcher({},'linux',unexpected),undefined)
  assert.equal(await modelDispatcher({DSH_COCHLEA_SYSTEM_PROXY:'0'},'win32',unexpected),undefined)
  const explicit=await modelDispatcher({HTTPS_PROXY:'http://example.invalid:3000'},'win32',unexpected)
  await explicit.destroy()
  const defaults={ProxyEnable:'0x1',ProxyServer:'127.0.0.1:8888',ProxyOverride:'<local>;*.example.invalid'}
  const proxy=await modelDispatcher({},'win32',key=>defaults[key])
  await proxy.destroy()
  assert.equal(await modelDispatcher({NO_PROXY:'*'},'win32',key=>defaults[key]),undefined)
})
