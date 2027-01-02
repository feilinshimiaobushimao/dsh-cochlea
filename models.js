import {createHash,randomUUID} from 'node:crypto'
import {createReadStream,createWriteStream,readFileSync} from 'node:fs'
import {lstat,mkdir,rename,unlink} from 'node:fs/promises'
import {basename,isAbsolute,join} from 'node:path'
import {homedir} from 'node:os'
import {createRequire} from 'node:module'
import {Readable,Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {assert} from './audio.js'
import {modelDispatcher} from './download.js'

// Immutable files, not Hugging Face "main". Never use a tool argument as a URL or path.
export const catalog=JSON.parse(readFileSync(new URL('./assets/models.json',import.meta.url),'utf8'))
export const names={
  vad:'Silero 语音检测',sensevoice:'SenseVoice 多语种语音与语气',paraformer:'Paraformer 普通话',
  'whisper-base':'Whisper Base 多语种听写','whisper-small':'Whisper Small 多语种听写',
  kiki:'Echora Kiki 逐句唱词 · Windows / Linux x64',
  'qwen3-asr':'Qwen3-ASR 0.6B 多语种复听',
  demucs:'HTDemucs 人声分离',ast:'AST 环境声',diarization:'说话人分段',embedding:'说话人聚类'
}
export const packs={
  speech:['vad','sensevoice'], song:['vad','whisper-base','demucs','ast'],
  vocals:['kiki','ast'], recheck:['vad','qwen3-asr','demucs','ast'],
  speakers:['diarization','embedding'], environment:['ast'],
  recommended:['vad','sensevoice','whisper-base','demucs','ast','diarization','embedding'],
  all:Object.keys(catalog)
}
export function components(key){
  assert(Object.hasOwn(catalog,key)||Object.hasOwn(packs,key),'未知模型包，请看 /cochlea --status。')
  return Object.hasOwn(catalog,key)?[key]:packs[key]
}
export function options(config={}){
  const root=config.modelDir||process.env.DSH_COCHLEA_MODELS||join(homedir(),'.cache','dsh-cochlea','models')
  assert(typeof root==='string'&&isAbsolute(root),'模型目录必须为绝对路径。')
  const mirror=config.mirror??process.env.DSH_COCHLEA_MIRROR??'huggingface.co'
  assert(['huggingface.co','hf-mirror.com'].includes(mirror),'模型来源可选 huggingface.co 或 hf-mirror.com。')
  return {root,mirror,offline:config.offline===true||process.env.DSH_COCHLEA_OFFLINE==='1'}
}
export function runtimes(){
  const require=createRequire(import.meta.url)
  const has=id=>{try{require.resolve(id);return true}catch{return false}}
  const platform=process.platform==='win32'?'win':process.platform
  return {speech:has('sherpa-onnx-node')&&has('sherpa-onnx-'+platform+'-'+process.arch),
    cpu:has('./assets/ort-cpu/bin/napi-v6/'+process.platform+'/'+process.arch+'/onnxruntime_binding.node')}
}
function entries(root,id){
  assert(Object.hasOwn(catalog,id),'未知组件。')
  return catalog[id].map(file=>({...file,path:join(root,id,basename(file.name))}))
}
const verified=new Map()
async function valid(file,signal){
  signal?.throwIfAborted()
  let info
  try{
    const dir=await lstat(join(file.path,'..'))
    if(!dir.isDirectory()||dir.isSymbolicLink())return false
    info=await lstat(file.path,{bigint:true})
  }catch{return false}
  if(!info.isFile()||info.size!==BigInt(file.size)||info.nlink!==1n)return false
  const tag=[info.dev,info.ino,info.ctimeNs,info.mtimeNs,file.sha256].join(':')
  if(verified.get(file.path)===tag)return true
  const h=createHash('sha256')
  for await(const chunk of createReadStream(file.path,{signal}))h.update(chunk)
  if(h.digest('hex')!==file.sha256)return false
  if(verified.size>=96)verified.clear()
  verified.set(file.path,tag)
  return true
}
export async function available(root,ids,signal){
  const result={}
  for(const id of new Set(ids)){
    const files=entries(root,id)
    if((await Promise.all(files.map(f=>valid(f,signal)))).every(Boolean)){
      result[id]=files.map(f=>f.path)
    }
  }
  return result
}
const size=id=>catalog[id].reduce((n,f)=>n+f.size,0)
export async function status(config={},signal){
  const {root,mirror,offline}=options(config)
  const keys=Object.keys(names),found=await available(root,keys,signal)
  const models=keys.map(id=>({id,title:names[id],bytes:size(id),installed:!!found[id]}))
  const groups=Object.entries(packs).map(([id,ids])=>({id,ids,bytes:ids.reduce((n,k)=>n+(found[k]?0:size(k)),0)}))
  return {models,groups,runtimes:runtimes(),mirror,offline,fixedMirror:!!(config.mirror||process.env.DSH_COCHLEA_MIRROR)}
}

export async function receive(response,file,part,signal,progress){
  assert(response.ok&&response.body,'模型站点暂时不可用。')
  const hash=createHash('sha256')
  let received=0
  const meter=new Transform({transform(chunk,_encoding,done){
    received+=chunk.length
    if(received>file.size)return done(new Error('下载超过登记大小。'))
    hash.update(chunk)
    progress?.(received)
    done(null,chunk)
  }})
  await pipeline(Readable.fromWeb(response.body),meter,createWriteStream(part,{flags:'wx',mode:0o600}),{signal})
  assert(received===file.size&&hash.digest('hex')===file.sha256,'下载内容校验失败，未启用该模型。')
}
const inflight=new Set()
const observers=new Set()
export function onInstalled(listener){
  observers.add(listener)
  return ()=>observers.delete(listener)
}
export async function install(key,config={},signal,progress){
  const {root,mirror,offline}=options(config)
  assert(!offline,'离线设置已开启，未请求网络。')
  const ids=components(key)
  assert(!inflight.has(root),'已有模型下载任务，请稍后再试。')
  inflight.add(root)
  let dispatcher
  try{
    let done=0
    const total=ids.reduce((n,id)=>n+size(id),0)
    for(const id of ids){
      const dir=join(root,id)
      await mkdir(dir,{recursive:true,mode:0o700})
      const info=await lstat(dir)
      assert(info.isDirectory()&&!info.isSymbolicLink(),'模型目录应为普通目录。')
      for(const f of entries(root,id)){
        signal?.throwIfAborted()
        if(!(await valid(f,signal))){
          const part=f.path+'.'+randomUUID()+'.part'
          const abort=new AbortController()
          const guard=AbortSignal.any([abort.signal,...(signal?[signal]:[])])
          let timer
          const report=n=>{
            clearTimeout(timer)
            timer=setTimeout(()=>abort.abort(),120000)
            progress?.({id,done:done+n,total})
          }
          try{
            report(0)
            if(dispatcher===undefined)dispatcher=(await modelDispatcher())??null
            let url='https://'+mirror+'/'+f.repo+'/resolve/'+f.rev+'/'+f.name
            let res
            for(let hop=0;hop<8;hop++){
              res=await fetch(url,{redirect:'manual',signal:guard,credentials:'omit',dispatcher:dispatcher??undefined})
              if(![301,302,303,307,308].includes(res.status))break
              await res.body?.cancel()
              const link=res.headers.get('location')
              assert(link,'下载重定向不完整。')
              const next=new URL(link,url)
              assert(next.protocol==='https:'&&!next.username&&!next.password,'模型下载仅允许 HTTPS。')
              url=next.href
            }
            await receive(res,f,part,guard,report)
            signal?.throwIfAborted()
            await rename(part,f.path)
          }catch(e){
            signal?.throwIfAborted()
            throw new Error('未安装 '+id+'。'+(/^[\u4e00-\u9fff]/.test(e.message)?e.message:
              '请检查网络、缓存目录及可用空间，也可切换模型来源或手动放入已校验的文件。'))
          }finally{
            clearTimeout(timer)
            abort.abort()
            await unlink(part).catch(()=>{})
          }
        }
        done+=f.size
        progress?.({id,done,total})
      }
    }
    for(const listener of observers){try{listener(root,ids)}catch{}}
    return ids
  }finally{
    inflight.delete(root)
    await dispatcher?.destroy().catch(()=>{})
  }
}
