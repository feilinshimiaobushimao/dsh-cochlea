import FFT from 'fft.js'
import {session,disposeAll,rms} from './neural.js'
import {resample,assert} from './audio.js'

const length=343980, N=4096, frames=336, bins=2048, hop=1024, offset=1536
const fft=new FFT(N)
const hann=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N))
const plane=bins*frames

// Preserve both channels in the waveform and STFT branches.
export function spectrum(mono,right){
  const mag=new Float32Array(4*plane)
  const wave=new Float64Array(N),spec=fft.createComplexArray()
  const channels=right?[mono,right]:[mono]
  for(const [c,channel] of channels.entries()){
    for(let t=0;t<frames;t++){
      for(let j=0;j<N;j++){
        const k=Math.abs(j+t*hop-offset)
        wave[j]=channel[k<length?k:2*length-2-k]*hann[j]
      }
      fft.realTransform(spec,wave)
      for(let k=0,p=2*plane*c+t;k<bins;k++,p+=frames){
        mag[p]=spec[2*k]
        mag[p+plane]=spec[2*k+1]
      }
    }
  }
  if(!right)mag.set(mag.subarray(0,2*plane),2*plane)
  return mag
}
export function inverse(freq,source=0,side=false){
  const sign=side?-1:1
  const out=new Float32Array(length),den=new Float32Array(length)
  const spec=fft.createComplexArray(),wave=fft.createComplexArray()
  for(let t=0;t<frames;t++){
    for(let k=0,p=4*plane*source+t;k<bins;k++,p+=frames){
      spec[2*k]=(freq[p]+sign*freq[p+2*plane])*.5
      spec[2*k+1]=(freq[p+plane]+sign*freq[p+3*plane])*.5
    }
    spec[2*bins]=spec[2*bins+1]=0
    fft.completeSpectrum(spec)
    fft.inverseTransform(wave,spec)
    for(let j=0;j<N;j++){
      const pos=t*hop-offset+j
      if(pos>=0&&pos<length){
        out[pos]+=hann[j]*wave[2*j]
        den[pos]+=hann[j]**2
      }
    }
  }
  for(let j=0;j<length;j++)out[j]/=Math.max(1e-6,den[j])
  return out
}
export async function vocalBlock(input,ort,model,side){
  const mix=new Float32Array(2*length)
  mix.set(input)
  mix.set(input,length)
  if(side)for(let i=0;i<side.length;i++){
    mix[i]+=side[i]
    mix[i+length]-=side[i]
  }
  const mag=spectrum(mix.subarray(0,length),side?mix.subarray(length):null)
  const feeds={mix:new ort.Tensor('float32',mix,[1,2,length]),mag:new ort.Tensor('float32',mag,[1,4,bins,frames])}
  let result
  try{
    result=await model.run(feeds)
    const freq=result.freq.data,time=result.time.data
    assert(freq.length===16*plane&&time.length===8*length,'人声分离模型不匹配。')
    const vocal=inverse(freq,3)
    for(let i=0;i<length;i++)vocal[i]+=.5*(time[6*length+i]+time[7*length+i])
    if(!side)return vocal
    const extra=inverse(freq,3,true)
    for(let i=0;i<length;i++)extra[i]+=.5*(time[6*length+i]-time[7*length+i])
    return {vocal,extra}
  }finally{disposeAll(result);disposeAll(feeds)}
}
export async function isolate(input,path,side){
  if(side)assert(side.length===input.length,'声道长度不匹配。')
  const {ort,model,backend}=await session(path)
  const fade=33075, stride=length-fade
  const y=new Float32Array(input.length),s=side?new Float32Array(input.length):null
  try{
    for(let i=0;i<input.length;i+=stride){
      const x=input.subarray(i,i+length)
      const other=side?.subarray(i,i+length)
      const out=rms(x)<.0001&&(!other||rms(other)<.0001)?null:await vocalBlock(x,ort,model,other)
      const v=out?.vocal??out
      for(let j=0;j<x.length;j++){
        const weight=i&&j<fade?j/fade:1
        y[i+j]=y[i+j]*(1-weight)+(v?.[j]??0)*weight
        if(s)s[i+j]=s[i+j]*(1-weight)+(out?.extra?.[j]??0)*weight
      }
      if(i+length>=input.length)break
    }
    const fraction=rms(y)/Math.max(rms(input),.00001)
    assert(Number.isFinite(fraction),'人声分离数值异常。')
    return {samples:resample(y,44100,16000),side:s?resample(s,44100,16000):undefined,fraction,backend}
  }finally{await model.release()}
}
