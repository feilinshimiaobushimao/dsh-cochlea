// Small public-API boundary shared by the 0.2, 0.3 and 0.4 registration pipelines.
import {homedir} from 'node:os'
import {join,isAbsolute,dirname} from 'node:path'
import {lstat,realpath,open} from 'node:fs/promises'
import {assert,cap,supports} from './audio.js'

export function service(ctx,name){
  try{return typeof ctx.get==='function'?ctx.get(name):ctx[name]}catch{return undefined}
}
// Only the interactive DSH command can supply an already admitted upload.
export const commandUpload=Symbol('cochlea command attachment')
function messages(agent) {
  const session=agent?.session
  if(typeof session?.deriveMessages!=='function')return []
  const history=session.deriveMessages()
  return Array.isArray(history)?history:[]
}
export function latestUpload(agent,file) {
  for(const m of messages(agent).slice().reverse()){
    if(m.role!=='user'||!Array.isArray(m.content))continue
    const files=m.content.filter(b=>b?.type==='file'&&supports(b.attachment?.name)).map(b=>b.attachment)
    if(!file){
      assert(files.length<=1,'本轮包含多段录音，请通过 file 指定一个文件名。')
      return files[0]
    }
    const matches=files.filter(b=>b.name===file)
    assert(matches.length<=1,'有多个同名附件，请改名再上传。')
    if(matches.length)return matches[0]
    // Explicit names may refer to an earlier attachment in the same conversation.
  }
}
async function fromAttachment(store,ref,signal){
  assert(typeof store?.readFileStream==='function','该 DSH 无附件流接口，请使用本地收件目录。')
  assert(Number.isSafeInteger(ref.bytes)&&ref.bytes>44&&ref.bytes<=cap,'只处理不超过 96 MiB 的音频附件。')
  const result=new Uint8Array(ref.bytes)
  let n=0
  for await(const block of store.readFileStream(ref,signal)){
    signal?.throwIfAborted()
    assert(n+block.length<=result.length,'附件大小已变化。')
    result.set(block,n); n+=block.length
  }
  assert(n===ref.bytes,'附件未读取完整。')
  return result
}
export async function readSource(ctx,exec,config,args) {
  const signal=exec.signal
  signal?.throwIfAborted()
  const ref=exec[commandUpload]??latestUpload(exec.agent,args.file)
  if(ref) {
    return {data:await fromAttachment(service(ctx,'attachments'),ref,signal),file:ref.name}
  }
  assert(args.file && config.inbox!==false,'请在本轮上传 WAV、MP3 或 FLAC 文件，或指定收件目录中的文件名。')
  const root=config.inbox||process.env.DSH_COCHLEA_DIR||join(homedir(),'Music','Cochlea')
  assert(isAbsolute(root),'本地音乐目录必须是绝对路径。')
  let fd
  try{
    const path=join(root,args.file)
    const base=await lstat(root),info=await lstat(path,{bigint:true})
    assert(base.isDirectory()&&!base.isSymbolicLink()&&info.isFile()&&info.nlink===1n&&
       dirname(await realpath(path))===await realpath(root),'只接受音乐目录内的普通文件。')
    fd=await open(path,'r')
    const live=await fd.stat({bigint:true})
    assert(live.isFile()&&live.dev===info.dev&&live.ino===info.ino&&live.nlink===1n,'读取期间文件已变化。')
    assert(live.size>44n&&live.size<=BigInt(cap),'音乐须为完整文件且不超过 96 MiB。')
    const data=new Uint8Array(Number(live.size))
    for(let n=0;n<data.length;){
      signal?.throwIfAborted()
      const {bytesRead}=await fd.read(data,n,Math.min(1048576,data.length-n),n)
      assert(bytesRead,'音乐文件读取不完整。')
      n+=bytesRead
    }
    return {data,file:args.file}
  }catch(e){
    signal?.throwIfAborted()
    if(e.code) throw new Error('找不到指定录音或无读取权限。请检查上传附件或耳蜗的收件目录。')
    throw e
  }finally{await fd?.close()}
}
export async function canSee(ctx,exec){
  const store=service(ctx,'attachments'),llm=service(ctx,'llm')
  if((typeof store?.saveImages!=='function'&&typeof store?.saveImage!=='function') ||
    typeof llm?.resolveModelInfo!=='function')return false
  try{
    const agent=exec.agent,session=agent?.session
    const route=session?.requestHeader?.()?.config??session?.requestContext?.()??agent?.options
    const provider=route?.provider??agent?.options?.provider
    const model=route?.model??agent?.options?.model
    if(!provider||!model)return false
    const info=await llm.resolveModelInfo(provider,model,exec.signal)
    return Array.isArray(info?.inputModalities)&&info.inputModalities.includes('image')
  }catch{exec.signal?.throwIfAborted();return false}
}
export async function save(ctx,bytes){
  const store=service(ctx,'attachments')
  const item={data:Buffer.from(bytes),mediaType:'image/png',name:'cochlea.png'}
  const ref=typeof store.saveImages==='function'?(await store.saveImages([item]))[0]:await store.saveImage(item)
  assert(ref&&typeof ref.attachmentId==='string'&&Number.isSafeInteger(ref.bytes)&&ref.mediaType?.startsWith('image/'),'附件存储未返回图片引用。')
  return JSON.parse(JSON.stringify(ref))
}
