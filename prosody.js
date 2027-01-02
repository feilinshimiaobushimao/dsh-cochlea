// Monophonic measurements only. Never infer age, identity or intentions.
import {resample} from './audio.js'
const median=(x,p=.5)=>x.length?[...x].sort((a,b)=>a-b)[Math.floor((x.length-1)*p)]:0
const semitones=(a,b)=>12*Math.log2(a/b)
const round=x=>Math.round(100*x)/100
const step=40, size=160
// Normalized correlation at 4 kHz, 40 ms window, 10 ms stride.
// Prefer the earliest credible local maximum to reduce octave ambiguity.
function measure(x,pos){
  let mean=0
  for(let j=0;j<size;j++)mean+=x[pos+j]/size
  let sum=0
  for(let j=0;j<size;j++)sum+=(x[pos+j]-mean)**2
  const db=Math.max(-100,10*Math.log10(sum/size))
  if(db< -60)return {db,hz:0,clarity:0}
  const c=new Float64Array(65)
  for(let lag=4;lag<c.length;lag++){
    let cross=0,a2=0,b2=0
    for(let j=lag;j<size;j++){
      const a=x[pos+j]-mean,b=x[pos+j-lag]-mean
      cross+=a*b;a2+=a*a;b2+=b*b
    }
    c[lag]=cross/Math.max(1e-12,Math.sqrt(a2*b2))
  }
  let peak=0
  for(let j=5;j<=63;j++){
    if(c[j]>=c[j-1]&&c[j]>c[j+1]&&c[j]>.53&&(!peak||c[j]>c[peak]+.09))peak=j
  }
  if(!peak)return {db,hz:0,clarity:0}
  const offset=.5*(c[peak-1]-c[peak+1])/(c[peak-1]+c[peak+1]-2*c[peak]||1)
  return {db,hz:4000/(peak+offset),clarity:c[peak]}
}
export function track(samples){
  const x=resample(samples,16000,4000),frames=[]
  for(let i=0;i+size<=x.length;i+=step)frames.push({...measure(x,i),time:i/4000+.02})
  return frames
}
function vibrato(frames){
  // Require a continuous, high-periodicity vowel and several modulation cycles.
  const n=84
  for(let i=0;i+n<=frames.length;i+=10){
    const window=frames.slice(i,i+n)
    if(window.some(f=>!f.hz||f.clarity<.66))continue
    const pitch=window.map(f=>semitones(f.hz,220))
    const m=median(pitch)
    if(pitch.some(x=>Math.abs(x-m)>1.45))continue
    const variation=median(pitch,.9)-median(pitch,.1)
    if(variation<.28||variation>2.2)continue
    let best={value:0}
    for(let lag=13;lag<=25;lag++){
      let a=0,b=0,c=0
      for(let j=lag;j<n;j++){
        const u=pitch[j]-m,v=pitch[j-lag]-m
        a+=u*v;b+=u*u;c+=v*v
      }
      const value=a/Math.max(.0001,Math.sqrt(b*c))
      if(value>best.value)best={value,lag}
    }
    if(best.value>.72)return {time:round(window[0].time),rate:Math.round(1000/best.lag)/10}
  }
}
export function prosody(frames,start,end,text='',song=false){
  const span=frames.slice(Math.max(0,Math.ceil((start-.02)*100)),Math.max(0,Math.ceil((end-.02)*100)))
  if(span.length<6)return {}
  const dbs=span.map(f=>f.db),top=median(dbs,.9)
  if(top< -57)return {quiet:true}
  const threshold=Math.max(-57,top-24)
  const strong=span.filter(f=>f.db>threshold)
  const voiced=strong.filter(f=>f.hz>0)
  const result={level:Math.round(top)}
  const units=text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[a-zA-ZÀ-ÿ0-9]+/gu)
  if(units?.length>=4&&end-start>=1.2)result.speed=round(units.length/(end-start))
  const pauses=[]
  for(let i=0;i<span.length;i++){
    if(span[i].db>threshold)continue
    const j=i
    while(i<span.length&&span[i].db<=threshold)i++
    if(i-j>=24&&j>2&&i<span.length-2)pauses.push({at:round(span[j].time),duration:round((i-j)/100)})
  }
  if(pauses.length)result.pauses=pauses.sort((a,b)=>b.duration-a.duration).slice(0,3).sort((a,b)=>a.at-b.at)
  if(voiced.length<10||voiced.length<.2*strong.length)return result
  const central=median(voiced.map(f=>f.hz))
  const clean=voiced.filter(f=>Math.abs(semitones(f.hz,central))<8)
  if(clean.length<10)return result
  result.pitch=Math.round(central)
  // The last voiced 320 ms, not the entire utterance.
  const tail=clean.filter(f=>f.time>=clean.at(-1).time-.32)
  if(tail.length>=10){
    const n=Math.floor(tail.length*.38)
    const shift=semitones(median(tail.slice(-n).map(f=>f.hz)),median(tail.slice(0,n).map(f=>f.hz)))
    result.tail=shift>1.5?'上扬':shift< -1.5?'下落':'较平'
  }
  const middle=median(strong.map(f=>f.db))
  const accent=clean.reduce((best,f)=>{
    const weight=f.db-middle+Math.min(4,Math.max(0,semitones(f.hz,central)))*.65
    return weight>best.weight?{weight,time:f.time}:best
  },{weight:5.5})
  if(accent.time!==undefined)result.stress=round(accent.time)
  if(song){
    const v=vibrato(span)
    if(v)result.vibrato=v
    if(clean.length>=50&&median(clean.map(f=>f.clarity))<.73)result.noisy=true
  }
  return result
}
