// Small public-API boundary shared by the 0.2, 0.3 and 0.4 registration pipelines.
import {homedir} from 'node:os'
import {join,isAbsolute,dirname} from 'node:path'
import {lstat,realpath,open} from 'node:fs/promises'
import {assert,buffered,supports} from './audio.js'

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
async function* checked(blocks,size,signal){
  let n=0
  for await(const block of blocks){
    signal?.throwIfAborted()
    assert(block instanceof Uint8Array&&n+block.length<=size,'附件大小已变化。')
    for(let i=0;i<block.length;i+=262144){
      const data=new Uint8Array(block.subarray(i,i+262144))
      n+=data.length
      yield data
    }
  }
  assert(n===size,'附件未读取完整。')
}
async function admitted(bytes,stream){
  assert(Number.isSafeInteger(bytes)&&bytes>44,'音频长度无效。')
  if(bytes>buffered)return {bytes,stream}
  const data=new Uint8Array(bytes)
  let n=0
  for await(const block of stream()){data.set(block,n);n+=block.length}
  assert(n===bytes,'文件未读取完整。')
  return {data}
}
export async function readSource(ctx,exec,config,args) {
  const signal=exec.signal
  signal?.throwIfAborted()
  const ref=exec[commandUpload]??latestUpload(exec.agent,args.file)
  if(ref) {
    assert(!args.reference,'上传附件不会关联本地歌词。请把歌曲和同名 .lrc 一起放入收件目录。')
    const store=service(ctx,'attachments')
    assert(typeof store?.readFileStream==='function','该 DSH 无附件流接口，请使用本地收件目录。')
    const audio=await admitted(ref.bytes,()=>checked(store.readFileStream(ref,signal),ref.bytes,signal))
    return {...audio,file:ref.name}
  }
  assert(args.file && config.inbox!==false,'请在本轮上传 WAV、MP3、FLAC、Ogg Opus/Vorbis 或 AMR 文件，或指定收件目录中的文件名。')
  const root=config.inbox||process.env.DSH_COCHLEA_DIR||join(homedir(),'Music','Cochlea')
  assert(isAbsolute(root),'本地音乐目录必须是绝对路径。')
  const audio=await readPlain(root,args.file,signal)
  if(!args.reference)return {...audio,file:args.file}
  let referenceText
  try{
    const {data:bytes}=await readPlain(root,args.file.replace(/\.[^.]+$/,'.lrc'),signal,true)
    referenceText=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  }catch{
    signal?.throwIfAborted()
    throw new Error('请检查同名 .lrc 文件，使用 UTF-8，大小不超过 256 KiB。')
  }
  return {...audio,file:args.file,referenceText}
}
async function readPlain(root,file,signal,text=false){
  try{
    const path=join(root,file)
    const base=await lstat(root),info=await lstat(path,{bigint:true})
    assert(base.isDirectory()&&!base.isSymbolicLink()&&info.isFile()&&info.nlink===1n&&
       dirname(await realpath(path))===await realpath(root),'只接受音乐目录内的普通文件。')
    const size=Number(info.size)
    if(text)assert(size>0&&size<=262144,'歌词文件大小无效。')
    async function* blocks(){
      signal?.throwIfAborted()
      const fd=await open(path,'r')
      try{
        const verify=async()=>{
          const s=await fd.stat({bigint:true})
          assert(s.isFile()&&s.dev===info.dev&&s.ino===info.ino&&s.nlink===1n&&s.size===info.size&&
            s.mtimeNs===info.mtimeNs&&s.ctimeNs===info.ctimeNs,'读取期间文件已变化。')
        }
        await verify()
        for(let n=0;n<size;){
          signal?.throwIfAborted()
          const data=new Uint8Array(Math.min(262144,size-n))
          const {bytesRead}=await fd.read(data,0,data.length,n)
          assert(bytesRead,'音乐文件读取不完整。')
          n+=bytesRead
          yield data.subarray(0,bytesRead)
        }
        await verify()
      }finally{await fd.close()}
    }
    if(!text)return await admitted(size,blocks)
    const data=new Uint8Array(size)
    let n=0
    for await(const block of blocks()){data.set(block,n);n+=block.length}
    return {data}
  }catch(e){
    signal?.throwIfAborted()
    if(e.code) throw new Error('找不到指定录音或无读取权限。请检查上传附件或耳蜗的收件目录。')
    throw e
  }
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
