import {readFileSync} from 'node:fs'
import FFT from 'fft.js'
import {session,disposeAll,rms} from './neural.js'

const labels=JSON.parse(readFileSync(new URL('./assets/audioset.json',import.meta.url),'utf8'))
const hzMel=f=>1127*Math.log1p(f/700)
const step=(hzMel(8000)-hzMel(20))/129
const filters=Array.from({length:128},(_,i)=>{
  const center=hzMel(20)+(i+1)*step
  const filter=[]
  for(let k=1;k<256;k++){
    const coefficient=1-Math.abs(hzMel(16000*k/512)-center)/step
    if(coefficient>0)filter.push([k,coefficient])
  }
  return filter
})
const window=Float64Array.from({length:400},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/399))
// Kaldi-compatible fbank. Pad in the log domain before AudioSet normalization.
export function fbank(x){
  const features=new Float32Array(1024*128)
  const fft=new FFT(512),wave=new Float64Array(512),spec=fft.createComplexArray()
  for(let i=0,offset=0;i<1024&&offset+400<=x.length;i++,offset+=160){
    let mean=0
    for(let k=0;k<400;k++)mean+=x[offset+k]/400
    let prev=x[offset]-mean
    for(let k=0;k<400;k++){
      const current=x[offset+k]-mean
      wave[k]=window[k]*(current-.97*prev)
      prev=current
    }
    fft.realTransform(spec,wave)
    for(let m=0;m<128;m++){
      let power=0
      for(const [bin,gain] of filters[m])power+=gain*(spec[2*bin]**2+spec[2*bin+1]**2)
      features[i*128+m]=Math.log(Math.max(1.1920928955078125e-7,power))
    }
  }
  for(let i=0;i<features.length;i++)features[i]=(features[i]+4.2677393)/(2*4.5689974)
  return features
}
// Report events rather than guessing identities or demographics from voices.
export function candidates(logits){
  if(logits.length!==labels.length)throw new Error('声音标签与分类器不匹配。')
  return labels.map((name,i)=>({name,score:1/(1+Math.exp(-logits[i])),i}))
    .filter(x=>x.score>=.10&&![1,2,3,32,33,34].includes(x.i))
    .sort((a,b)=>b.score-a.score).slice(0,4)
    .map(({name,score})=>({name,score:+score.toFixed(2)}))
}
export async function events(samples,path){
  const {ort,model,backend}=await session(path)
  const windows=[]
  try{
    const count=Math.ceil(samples.length/160000)
    for(let i=0;i<count;i++){
      const start=Math.floor(i*samples.length/count),end=Math.floor((i+1)*samples.length/count)
      const x=samples.subarray(start,end)
      const window={start:start/16000,end:end/16000,events:[]}
      windows.push(window)
      if(rms(x)<.00032){window.quiet=true;continue}
      const feeds={[model.inputNames[0]]:new ort.Tensor('float32',fbank(x),[1,1024,128])}
      let out
      try{
        out=await model.run(feeds)
        const logits=out[model.outputNames[0]].data
        window.events=candidates(logits)
        // Use AudioSet ids, never a substring such as "singing" in "Singing bowl".
        const score=(...ids)=>1/(1+Math.exp(-Math.max(...ids)))
        window.singing=score(...logits.slice(27,37),logits[254],logits[255])
        window.ensemble=score(logits[28],logits[238])
        window.voice=Math.max(score(...logits.slice(0,16)),window.singing)
      }finally{disposeAll(feeds);disposeAll(out)}
    }
    return {windows,backend}
  }finally{await model.release()}
}
