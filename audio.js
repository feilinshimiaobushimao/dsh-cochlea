// Pull byte ranges from one admitted input. No URLs, external codecs, shell or audio cache.
export function assert(condition, message) {if(!condition) throw new Error(message)}
export const invalid='无法解码。请用常规 WAV、MP3、FLAC、Ogg Opus、Ogg Vorbis 或 AMR 文件。'
export const cap=96*1024*1024 // DSH dictation only
export const buffered=8*1024*1024 // larger inputs are streamed
export const supports=name=>typeof name==='string' && /\.(wav|mp3|flac|ogg|oga|opus|amr|awb)$/i.test(name)
export const modes=['music','speech','song','environment','all']
export const engines=['auto','sensevoice','paraformer','whisper-base','whisper-small','qwen3-asr','kiki']
export const languages=['auto','zh','en','ja','ko','yue','fr','de','es','ru','it','pt','th','vi','id']
const allowed=['file','start','seconds','channel','rhythm','mode','source','asr','language','speakers','reference','detail']
export function validate(args) {
  assert(args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>allowed.includes(k)),'聆听参数不受支持。')
  const {mode='music',source='file',asr='auto',language='auto',speakers=0,reference=false,detail='normal'}=args
  const {file,start=0,seconds=source==='live'?20:undefined,channel='auto',rhythm=false}=args
  assert(modes.includes(mode)&&['live','file','follow'].includes(source),'未知模式或音源。')
  assert(engines.includes(asr)&&languages.includes(language),'不支持的识别器或语言。')
  assert(asr!=='kiki'||['song','all'].includes(mode),'Echora Kiki 用于歌曲或综合聆听。')
  assert(Number.isInteger(speakers)&&speakers>=0&&speakers<=8,'speakers 填 0 自动分人、1 不分人，或 2–8 人。')
  assert(typeof reference==='boolean'&&['normal','full'].includes(detail),'reference 应为布尔值，detail 可选 normal 或 full。')
  assert(source!=='live'||(file===undefined&&!start&&!reference&&seconds<=90),'共听只可分析最近 3–90 秒，请去掉文件名、起点和歌词文件。')
  assert(source!=='follow'||(file===undefined&&!start&&!reference&&args.seconds===undefined),
    '跟听范围由用户共享的时长决定，请去掉文件名、起点、秒数和歌词文件。')
  assert(!reference||(['song','all'].includes(mode)&&file!==undefined),'仅可为指定的本地歌曲选用同名 .lrc 文件。')
  assert(typeof rhythm==='boolean','rhythm 必须是布尔值。')
  assert(['image','auto','symbols'].includes(channel),'channel 必须是 auto、image 或 symbols。')
  if(file!==undefined) assert(supports(file)&&file.length<=230&&!/[\\/:*?"<>|\x00-\x1f]/.test(file)&&!file.startsWith('.')&&!/^(con|aux|prn|nul|com\d|lpt\d)\./i.test(file),'仅接收当前上传文件名或指定目录内的文件名，不能用路径或网址。')
  assert(Number.isFinite(start)&&start>=0&&Number.isSafeInteger(Math.round(start*192000)),'起点须为有效的非负秒数。')
  assert(seconds===undefined||Number.isFinite(seconds)&&seconds>=3&&Number.isSafeInteger(Math.round(seconds*192000)),'选区至少 3 秒，省略秒数可听到结尾。')
  return {file,start,seconds,channel,rhythm,source,mode,asr,language,speakers,reference,detail}
}
// A near-perfect phase inversion can make a stereo recording disappear
// when folded down. In that case alone, keep the strongest channel.
export function survivingChannel(n,count,at){
  if(count===1)return -1
  const energies=new Float64Array(count)
  let mixed=0
  const hop=Math.max(1,Math.ceil(n/8192))
  for(let i=0;i<n;i+=hop){
    let sum=0
    for(let c=0;c<count;c++){
      const v=at(i,c)
      energies[c]+=v*v
      sum+=v
    }
    mixed+=(sum/count)**2
  }
  const max=Math.max(...energies)
  return max>1e-8&&mixed<max*.001?energies.indexOf(max):-1
}
// 32-tap, phase-quantized windowed sinc. Low-pass before reducing the sample rate.
export function resample(x,rate,target=48000) {
  if(rate===target)return x
  const ratio=rate/target, out=new Float32Array(Math.round(x.length/ratio))
  const fc=Math.min(1,1/ratio)*0.97,bank=new Map()
  for(let i=0;i<out.length;i++) {
    const pos=i*ratio, at=Math.floor(pos),phase=Math.round((pos-at)*1024)
    let k=bank.get(phase)
    if(!k){
      k=new Float64Array(32); let sum=0
      for(let j=0;j<32;j++){
        const u=j-15-phase/1024, z=Math.PI*u*fc
        k[j]=(z===0?1:Math.sin(z)/z)*(.5+.5*Math.cos(Math.PI*u/16))
        sum+=k[j]
      }
      for(let j=0;j<32;j++) k[j]/=sum
      bank.set(phase,k)
    }
    let value=0
    for(let j=Math.max(0,15-at);j<32&&at+j-15<x.length;j++) value+=k[j]*x[at+j-15]
    out[i]=value
  }
  return out
}
export async function decode(src,file,start,seconds,minimum=2) {
  const {pieces}=await import('./decode.js')
  const parts=[]
  for await(const p of pieces([src],{file,start,seconds,minimum,bytes:src.length}))parts.push(p.samples)
  if(parts.length===1)return parts[0]
  const out=new Float32Array(parts.reduce((s,p)=>s+p.length,0))
  let at=0
  for(const part of parts){out.set(part,at);at+=part.length}
  return out
}
