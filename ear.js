import FFT from 'fft.js'
import {readFile} from 'node:fs/promises'
import {assert} from './audio.js'
const N=1024, rate=48000, T=10*rate,fft=new FFT(N)
const hann=Float64Array.from({length:N},(_,i)=>0.5-0.5*Math.cos(2*Math.PI*i/N))
const hzToMel=f=>f<1000?0.015*f:15+27*Math.log(f/1000)/Math.log(6.4)
const melToHz=m=>m<15?m/0.015:1000*Math.pow(6.4,(m-15)/27)
const edges=Array.from({length:66},(_,i)=>melToHz(hzToMel(50)+(hzToMel(14000)-hzToMel(50))*i/65))
const filters=Array.from({length:64},(_,i)=>{
  const [a,b,c]=edges.slice(i,i+3)
  const row=[]
  for(let k=0;k<=512;k++){
    const f=k*rate/N
    if(f>a&&f<c)row.push([k,2*Math.min((f-a)/(b-a),(c-f)/(c-b))/(c-a)])
  }
  return row
})
export function logMel(x){
  assert(x.length>0&&x.length<=T,'窗口长度不匹配。')
  const padded=new Float32Array(T)
  for(let i=0;i+x.length<=T;i+=x.length)padded.set(x,i)
  const out=new Float32Array(1001*64), w=new Float64Array(N), spec=fft.createComplexArray(),pow=new Float64Array(513)
  for(let t=0;t<1001;t++){
    for(let i=0;i<N;i++){
      const j=Math.abs(t*480+i-512)
      w[i]=hann[i]*padded[j<T?j:2*T-2-j]
    }
    fft.realTransform(spec,w)
    for(let k=0;k<=512;k++)pow[k]=spec[2*k]**2+spec[2*k+1]**2
    for(let m=0;m<64;m++){
      let sum=0
      for(const [k,g] of filters[m])sum+=pow[k]*g
      out[t*64+m]=10*Math.log10(Math.max(1e-10,sum))
    }
  }
  return out
}
const clip=x=>Math.max(-1,Math.min(1,x))
const unit=x=>Math.max(0,Math.min(1,x))
export function head(embedding,h){
  const norm=Math.hypot(...embedding)
  assert(Number.isFinite(norm)&&norm>1e-8&&embedding.length===512 && h.length===9232,'模型输出不兼容。')
  const v=Float64Array.from(embedding,x=>x/norm)
  const raw=Array.from({length:16},(_,j)=>{
    let s=h[9216+j]
    for(let i=0;i<512;i++)s+=(v[i]-h[i])/h[512+i]*h[1024+j*512+i]
    return s
  })
  return {v,emotions:raw.slice(0,13).map(x=>1/(1+Math.exp(-x))),
    valence:clip(-.057+1.251*clip(raw[13])),energy:clip(-.013+1.098*clip(raw[14])),tension:clip(-.003+1.283*clip(raw[15]))}
}
export async function createEar(){
  const [ort,weights,headBytes]=await Promise.all([import('./assets/ort/ort.node.min.mjs'),
    readFile(new URL('assets/clap_audio_fp16.onnx',import.meta.url)),readFile(new URL('assets/head.f32',import.meta.url))])
  ort.env.wasm.numThreads=1
  ort.env.wasm.proxy=false
  const session=await ort.InferenceSession.create(new Uint8Array(weights.buffer,weights.byteOffset,weights.byteLength),{executionProviders:['wasm']})
  const h=Float32Array.from({length:headBytes.length/4},(_,i)=>headBytes.readFloatLE(4*i))
  return {
    async infer(x){
      const input=new ort.Tensor('float32',logMel(x),[1,1,1001,64])
      const r=await session.run({input_features:input})
      try{return head(r.audio_embeds.data,h)}finally{input.dispose();r.audio_embeds.dispose()}
    },
    close:()=>session.release()
  }
}
export function envelope(x){
  const bins=[]
  let prev=0, floor=0
  for(let i=0;i<x.length;i+=4800){
    let sum=0,hi=0,peak=0
    const len=Math.min(4800,x.length-i)
    for(let j=i;j<i+len;j++){
      const y=x[j];sum+=y*y;hi+=(y-prev)**2;prev=y;peak=Math.max(peak,Math.abs(y))
    }
    const db=Math.max(-100,10*Math.log10(sum/len))
    const l=unit((db+64)/54)
    const hit=unit((l-floor)*3)*unit(peak*20)
    floor=.52*floor+.48*l
    bins.push({db,hit,brightness:sum<1e-8?0:unit(Math.sqrt(hi/sum)*1.8)})
  }
  const sorted=bins.map(b=>b.db).sort((a,b)=>a-b)
  const top=Math.max(-52,sorted[Math.floor(sorted.length*.95)])
  for(const b of bins)b.level=b.db< -65?0:unit((b.db-top+54)/58)
  return bins
}
function windows(bins,n){
  // Prefer a cut at a sustained change in level over a cut in the middle of a gesture.
  const at=(lo,hi)=>10*Math.log10(bins.slice(lo,hi).reduce((s,b)=>s+10**(b.db/10),0)/Math.max(1,hi-lo))
  const candidates=[]
  for(let k=40;k<=bins.length-40;k++){
    const left=at(k-15,k),right=at(k,k+15)
    const contrast=Math.abs(left-right)
    if(contrast>10&&Math.max(left,right)>-42)candidates.push({k,contrast})
  }
  const cuts=[0,n]
  for(const {k} of candidates.sort((a,b)=>b.contrast-a.contrast)){
    const edge=k*4800
    if(cuts.every(x=>Math.abs(x-edge)>=4*rate))cuts.push(edge)
  }
  cuts.sort((a,b)=>a-b)
  const result=[]
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1],len=cuts[i]-a,count=Math.ceil(len/T)
    for(let j=0;j<count;j++)result.push([a+Math.floor(j*len/count),a+Math.floor((j+1)*len/count)])
  }
  return result
}
export async function analyze(x,ear) {
  const n=x.length
  let peak=0, total=0
  for(const y of x){peak=Math.max(peak,Math.abs(y));total+=y*y}
  const gain=Math.min(12,0.96/Math.max(peak,1e-6),.07/Math.max(Math.sqrt(total/n),1e-6))
  const y=x.map(v=>v*gain)
  const envelopeData=envelope(y),segments=[]
  let prior
  for(const [offset,end] of windows(envelopeData,n)){
    const win=y.subarray(offset,end)
    let sum=0
    for(const v of win)sum+=v*v
    const center=(offset+win.length/2)/rate,span={start:offset/rate,end:end/rate,center}
    if(sum/win.length<1e-7){
      segments.push({...span,valence:0,energy:-1,tension:-1,emotions:new Array(13).fill(0),novelty:0,quiet:true})
      prior=undefined
      continue
    }
    const {v,...state}=await ear.infer(win)
    const novelty=prior?unit(1-v.reduce((s,a,i)=>s+a*prior[i],0)):0
    segments.push({...state,...span,novelty,quiet:false})
    prior=v
  }
  let win=0
  const frames=envelopeData.map((s,i)=>{
    const t=(i+.5)/10
    while(win+1<segments.length&&t>segments[win+1].center)win++
    const a=segments[win],b=segments[win+1]||a
    const mix=a===b?0:unit(.5+(t-a.end)/1.8)
    const blend=(x,y)=>x+(y-x)*mix
    const e=a.emotions.map((x,j)=>blend(x,b.emotions[j]))
    return {db:s.db-20*Math.log10(gain),level:s.level,hit:s.hit,brightness:s.brightness,
      v:blend(a.valence,b.valence),a:blend(a.energy,b.energy),t:blend(a.tension,b.tension),
      soft:Math.max(e[0],e[1]),nostalgia:e[2],shade:Math.max(e[3],e[11]),power:Math.max(e[6],e[8],e[9],e[10]),
      light:Math.max(e[4],e[5],e[7]),play:e[5],novelty:blend(a.novelty,b.novelty)}
  })
  return {segments,frames,duration:n/rate}
}
