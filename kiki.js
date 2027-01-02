import FFT from 'fft.js'
import {readFile,writeFile,lstat} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join,dirname} from 'node:path'
import {track,prosody} from './prosody.js'
import {plain} from './timeline.js'
import {lyric,similarity} from './singing.js'
import {createRequire} from 'node:module'
import {disposeAll} from './neural.js'
import {assert} from './audio.js'

// Whisper's 400-point DFT is not a power of two. A chirp convolution with
// two 1024-point FFTs computes the original bins exactly, without shifting
// either the filterbank centres or the frame clock.
const fft=new FFT(1024)
const kernel=new Float64Array(2048),chirp=new Float64Array(800)
const factors=new Float64Array(2048)
for(let i=0;i<400;i++){
  const phase=Math.PI*i*i/400,re=Math.cos(phase),im=Math.sin(phase)
  const h=.5-.5*Math.cos(2*Math.PI*i/400)
  chirp[2*i]=re*h;chirp[2*i+1]=-im*h
  kernel[2*i]=re;kernel[2*i+1]=im
  if(i){kernel[2048-2*i]=re;kernel[2049-2*i]=im}
}
fft.transform(factors,kernel)
const mel=x=>x<1000?x*.015:15+Math.log(x/1000)*27/Math.log(6.4)
const hz=m=>m<15?m/.015:1000*Math.exp((m-15)*Math.log(6.4)/27)
const edges=Array.from({length:82},(_,i)=>hz(mel(8000)*i/81))
const filters=Array.from({length:80},(_,i)=>{
  const [a,b,c]=edges.slice(i,i+3),pairs=[]
  for(let j=1;j<201;j++){
    const x=40*j
    if(x>a&&x<c)pairs.push([j,2*Math.min((x-a)/(b-a),(c-x)/(c-b))/(c-a)])
  }
  return pairs
})
export function whisperMel(x){
  assert(x.length>0&&x.length<=480000,'声乐窗口无效。')
  const input=new Float64Array(2048),spec=new Float64Array(2048),output=new Float64Array(2048)
  const pow=new Float64Array(201),mels=new Float32Array(80*3000)
  mels.fill(-10)
  let peak=-10
  for(let t=0;t<3000&&t*160-200<x.length;t++){
    for(let j=0;j<400;j++){
      const k=Math.abs(t*160+j-200),v=x[k>=480000?959998-k:k]??0
      input[2*j]=v*chirp[2*j]
      input[2*j+1]=v*chirp[2*j+1]
    }
    fft.transform(spec,input)
    for(let j=0;j<2048;j+=2){
      const re=spec[j],im=spec[j+1]
      spec[j]=re*factors[j]-im*factors[j+1]
      spec[j+1]=re*factors[j+1]+im*factors[j]
    }
    fft.inverseTransform(output,spec)
    for(let k=0;k<201;k++)pow[k]=output[2*k]**2+output[2*k+1]**2
    for(let j=0;j<80;j++){
      let total=0
      for(const [k,w] of filters[j])total+=pow[k]*w
      const val=Math.log10(Math.max(total,1e-10))
      peak=Math.max(peak,val)
      mels[j*3000+t]=val
    }
  }
  for(let i=0;i<mels.length;i++)mels[i]=(Math.max(mels[i],peak-8)+4)/4
  return mels
}
function dictionary(json){
  const bytes=new Map()
  let next=256
  for(let b=0;b<=255;b++){
    const code=(b>=33&&b<=126||b>=161&&b<=172||b>=174)?b:next++
    bytes.set(String.fromCodePoint(code),b)
  }
  const table=[]
  for(const [text,id] of Object.entries(json.model.vocab)){
    table[id]=Buffer.from(Array.from(text,c=>bytes.get(c)))
  }
  return ids=>Buffer.concat(ids.map(id=>table[id]??Buffer.alloc(0))).toString('utf8')
}
export function prompt(count,task=[3167,3114,279,7699,13]){
  const ids=[151644,8948,198,2610,525,264,10950,17847,13,151645,198,151644,872,198,151669]
  let at=0
  for(let s=5;s<=count/12.5;s+=5){
    while(at<62*(s/5)){ids.push(151671);at++}
    for(const d of String(s))ids.push(15+Number(d))
  }
  while(at++<count)ids.push(151671)
  ids.push(151670,198,...task,151645,198,151644,77091,198)
  return ids
}
const names=Array.from({length:28},(_,i)=>['k'+i,'v'+i]).flat()
function inputs(ort,ids,audio,past,cache){
  const n=ids.length,total=n+past
  const f32=(data,...shape)=>new ort.Tensor('float32',data,shape)
  const zero=(...shape)=>f32(new Float32Array(shape.reduce((a,b)=>a*b,1)),...shape)
  const data={ids:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[n]),
    audio:zero(n,1024),cos:zero(n,128),sin:zero(n,128),mask:zero(n,total)}
  let a=0
  for(let i=0;i<n;i++){
    if(ids[i]===151671){
      data.audio.data.set(audio.subarray(a,a+1024),1024*i)
      a+=1024
    }
    for(let j=0;j<64;j++){
      const p=(i+past)/Math.pow(1000000,j/64)
      data.cos.data[i*128+j]=data.cos.data[i*128+j+64]=Math.cos(p)
      data.sin.data[i*128+j]=data.sin.data[i*128+j+64]=Math.sin(p)
    }
    data.mask.data.fill(-1e4,i*total+past+i+1,(i+1)*total)
  }
  for(const key of names)data['past_'+key]=cache?.['next_'+key]??zero(1,8,0,128)
  return data
}
// ORT resolves external data relative to the graph. Install only the two
// small, immutable graph descriptions beside the already verified weights.
// Never load code, prompts or node modules from the model folder.
const graphHashes={encoder:'7695b0b5e8550c7314dd4d637095b7476fb1668a125e330a4150579e9081846c',
  decoder:'8a11be86fa88c3116baaa6989dc362fdd25833609910d8bb7514b1f4eadc70a6'}
export async function graph(root,id){
  const hash=graphHashes[id]
  assert(Object.hasOwn(graphHashes,id),'未知声乐推理图。')
  const name='kiki-'+id+'-'+hash.slice(0,12)+'.onnx'
  const path=join(root,name)
  const data=await readFile(new URL('./assets/kiki/kiki-'+id+'.onnx',import.meta.url))
  assert(createHash('sha256').update(data).digest('hex')===hash,'内置声乐推理图校验失败。')
  try{await writeFile(path,data,{flag:'wx',mode:0o600})}
  catch(e){if(e.code!=='EEXIST')throw e}
  const info=await lstat(path)
  assert(info.isFile()&&info.nlink===1&&info.size===data.length&&(await readFile(path)).equals(data),
    '声乐推理图不匹配，请检查模型缓存。')
  return path
}
async function load(root,id){
  const ort=createRequire(import.meta.url)('./assets/ort-cpu/dist/index.js')
  const model=await ort.InferenceSession.create(await graph(root,id),{
    executionProviders:['cpu'],intraOpNumThreads:6,interOpNumThreads:1,graphOptimizationLevel:'all',logSeverityLevel:3
  })
  return {ort,model}
}
export async function encode(root,samples){
  const {ort,model}=await load(root,'encoder')
  const result=new Float32Array(Math.ceil(samples.length/1280)*1024)
  try{
    for(let i=0;i<samples.length;i+=480000){
      const x=samples.subarray(i,i+480000)
      const feeds={mel:new ort.Tensor('float32',whisperMel(x),[1,80,3000])}
      let out
      try{
        out=await model.run(feeds)
        result.set(out.audio.data.subarray(0,Math.ceil(x.length/1280)*1024),i/1280*1024)
      }finally{disposeAll(out);disposeAll(feeds)}
    }
    return result
  }finally{await model.release()}
}
// Generated lyrics can repeat, but a sentence with identical absolute
// timestamps cannot recur at exactly that time indefinitely.
export function stuck(ids){
  const n=ids.length
  for(let width=1;width<=Math.min(64,Math.floor(n/3));width++){
    const repeat=width<6?6:width<13?4:3
    if(n<width*repeat)continue
    let i=n-1
    while(i>=n-width*(repeat-1)&&ids[i]===ids[i-width])i--
    if(i<n-width*(repeat-1))return true
  }
  return false
}
export async function decoder(root){
  const {ort,model}=await load(root,'decoder')
  const decode=dictionary(JSON.parse(await readFile(join(root,'tokenizer.json'),'utf8')))
  return {
    close:()=>model.release(),
    async transcribe(audio,task,max=720,bracket=false){
      let ids=prompt(audio.length/1024,task),past=0,cache
      const result=[]
      // Only an opening bracket is supplied on a format retry. All time
      // digits, speaker markers and words still come from acoustic decoding.
      if(bracket){ids.push(58);result.push(58)}
      try{
        for(let i=0;i<max;i++){
          const feeds=inputs(ort,ids,audio,past,cache)
          let next
          try{next=await model.run(feeds)}
          finally{disposeAll(feeds);cache=null}
          cache=next
          const logits=cache.logits.data
          let best=0
          for(let j=1;j<151646;j++)if(logits[j]>logits[best])best=j
          cache.logits.dispose()
          delete cache.logits
          if(best>=151643)break
          result.push(best)
          past+=ids.length
          ids=[best]
          if(stuck(result))break
          if(result.length===24&&!/\[\d/.test(decode(result)))break
        }
        return decode(result)
      }finally{disposeAll(cache)}
    }
  }
}

// Only a small fixed set of instructions and language names is accepted.
// No filenames, reference lyrics or conversation text enter the decoder.
const languageIds={zh:[8453],en:[6364],ja:[10769],ko:[16134],yue:[72366,2367],fr:[8585],de:[5938],
  es:[15154],ru:[8522],it:[14811],pt:[42188],th:[26392],vi:[48477],id:[58829]}
const taskFor=lang=>Object.hasOwn(languageIds,lang)?
  [3167,3114,279,7699,304,...languageIds[lang],13,3155,537,14683,432,13]:undefined
const overlap=(a,b)=>Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start))
export function timedLines(text,lead,duration,total,evidence=[]){
  const rows=[]
  let rejected=0
  // Accept only complete timestamped lines. Keep real repeated sections at
  // different times. A line crossing the boundary belongs to one core only.
  const pattern=/\[(\d{1,3}(?:\.\d+)?)\]\s*(?:\[([^\]\r\n\d][^\]\r\n]{0,26})\])?\s*([^\[\]]{1,600}?)\s*\[(\d{1,3}(?:\.\d+)?)\]/gu
  for(const [,a,tag='',content,b] of text.matchAll(pattern)){
    if(/music$|instrument|noise|silence|applause|humming|伴奏|音乐|哼唱/i.test(tag))continue
    const s=Number(a),t=Number(b)
    if(s>=total||t>total+.35||t-s<.12||t-s>32){rejected++;continue}
    const row={start:s-lead,end:Math.min(total,t)-lead,text:lyric(plain(content))}
    const mid=(row.start+row.end)*.5
    if(mid<0||mid>=duration||!row.text)continue
    if(evidence.length&&!evidence.some(e=>e.allowed&&overlap(row,e)>.08))continue
    if(rows.some(r=>overlap(r,row)>.6*Math.min(r.end-r.start,row.end-row.start)&&similarity(r.text,row.text)>.82)){
      rejected++
      continue
    }
    if(rows.at(-1)?.start>row.start+.5){rejected++;continue}
    if(/multi|choir|合唱/i.test(tag)||evidence.some(e=>e.ensemble&&overlap(row,e)>.2))row.polyphony=true
    rows.push(row)
  }
  return {rows,rejected}
}
export async function readWindow(engine,audio,{task,lead,duration,total,evidence,limit},notes){
  const parse=text=>timedLines(text,lead,duration,total,evidence)
  let text=await engine.transcribe(audio,task,limit)
  let result=parse(text)
  if(!result.rows.length&&text.trim()&&!/\[\d+(?:\.\d+)?\]/.test(text)&&
    (!evidence?.length||evidence.some(e=>e.sung))){
    // A language hint can elicit plain prose. Reuse the audio features,
    // remove the hint and ask the same model for its timed format.
    const retry=await engine.transcribe(audio,undefined,limit,!task)
    const alternative=parse(retry)
    notes.push('有候选缺少时间标记，已用相同音频重新辨句。未将整段文字猜配到具体时刻。')
    if(alternative.rows.length){result=alternative;text=retry}
  }
  if(result.rejected||text.trim()&&!/\[\d+(?:\.\d+)?\]$/.test(text.trim()))
    notes.push('存在不完整、重复或时间异常的候选，已忽略异常内容。')
  return result.rows
}
export async function sing(samples,models,opts){
  const root=dirname(models.kiki[0])
  const {duration,language,before,after,evidence,alternate}=opts
  const lead=(before?.length??0)/16000
  const x=new Float32Array(samples.length+(before?.length??0)+(after?.length??0))
  if(before)x.set(before)
  x.set(samples,before?.length??0)
  if(after)x.set(after,samples.length+(before?.length??0))
  const task=taskFor(language)
  const audio=await encode(root,x)
  const second=alternate?await encode(root,alternate):null
  const engine=await decoder(root)
  const notes=['唱词时间为估计，重叠声部、长音和专名容易误听。未逐一识别歌手或声部。']
  try{
    const limit=Math.min(900,Math.ceil(x.length/16000*14+64))
    const rows=await readWindow(engine,audio,{task,lead,duration,total:x.length/16000,evidence,limit},notes)
    const frames=track(alternate??samples)
    let more=[]
    if(second){
      more=await readWindow(engine,second,{lead:0,duration,total:duration,evidence,limit},notes)
      notes.push('用分离人声复核同期混音。两次听写接近也可能误听。')
      for(const r of more){
        if(rows.every(s=>overlap(s,r)<.15)&&r.start>.35&&r.end<duration-.35)
          rows.push({...r,check:'仅分离人声辨出，待核'})
      }
      rows.sort((a,b)=>a.start-b.start)
    }
    for(const row of rows){
      const a=Math.max(0,row.start),b=Math.min(duration,row.end)
      if(a===row.start&&b===row.end)row.prosody=prosody(frames,a,b,row.text,true)
      if(row.check)continue
      if(second){
        const matches=more.filter(r=>overlap(row,r)>.28*Math.min(r.end-r.start,row.end-row.start))
        const score=similarity(row.text,matches.map(r=>r.text).join(' '))
        row.check=score>.79?'两次听写接近':score>.45?'复听有分歧，待核':'未获复听支持，低可信'
      }else row.check=row.polyphony?'疑似多声部重叠，待核':'单路听写，待核'
    }
    if(!rows.length)notes.push('本段没有可靠的带时间唱词，未补写。')
    return {rows,notes:[...new Set(notes)],asr:'Echora Kiki'}
  }finally{await engine.close()}
}
