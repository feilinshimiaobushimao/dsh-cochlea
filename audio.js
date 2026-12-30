// Decoding is restricted to in-memory data. No URLs, executable codecs or shell.
export function assert(condition, message) {if(!condition) throw new Error(message)}
const invalid='无法解码。请用常规 WAV、MP3 或 FLAC 音乐文件。'
export const cap=96*1024*1024
export const supports=name=>typeof name==='string' && /\.(wav|mp3|flac)$/i.test(name)
export function validate(args) {
  const {file,start=0,seconds=300,channel='auto',rhythm=false}=args
  assert(typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>['file','start','seconds','channel','rhythm'].includes(k)),'只支持 file、start、seconds、channel、rhythm。')
  assert(typeof rhythm==='boolean','rhythm 必须是布尔值。')
  assert(['image','auto','symbols'].includes(channel),'channel 必须是 auto、image 或 symbols。')
  if(file!==undefined) assert(supports(file)&&file.length<=230&&!/[\\/:*?"<>|\x00-\x1f]/.test(file)&&!file.startsWith('.')&&!/^(con|aux|prn|nul|com\d|lpt\d)\./i.test(file),'仅接收当前上传文件名或指定目录内的文件名，不能用路径或网址。')
  assert(Number.isFinite(start)&&start>=0&&start<=3600,'起点应在 0 到 3600 秒。')
  assert(Number.isFinite(seconds)&&seconds>=3&&seconds<=360,'每次可以听 3 到 360 秒。')
  return {file,start,seconds,channel,rhythm}
}
function wav(src,start,duration) {
  const b=Buffer.from(src.buffer,src.byteOffset,src.byteLength)
  assert(b.toString('latin1',0,4)==='RIFF'&&b.toString('latin1',8,12)==='WAVE',invalid)
  let audio=0,rate,channels,bits,stride,type,size
  for(let i=12,j=0;i+8<=b.length&&j<200;j++){
    const tag=b.toString('latin1',i,i+4),n=b.readUInt32LE(i+4); i+=8
    assert(n+i<=b.length,invalid)
    if(tag==='fmt '){
      assert(n>=16,invalid)
      type=b.readUInt16LE(i)
      if(type===65534 && n>=40) type=b.readUInt16LE(i+24)
      channels=b.readUInt16LE(i+2); rate=b.readUInt32LE(i+4)
      stride=b.readUInt16LE(i+12); bits=b.readUInt16LE(i+14)
    }else if(tag==='data'){audio=i;size=n;break}
    i+=n+n%2
  }
  assert(audio && size && rate>=8000 && rate<=192000 && channels>=1 && channels<=8 &&
    stride===channels*bits/8 && ((type===1&&[8,16,24,32].includes(bits))||(type===3&&bits===32)),invalid)
  const first=Math.round(start*rate),n=Math.min(Math.floor(size/stride)-first,Math.round(duration*rate))
  assert(n>0,'起点已超过录音时长。')
  const samples=new Float32Array(n)
  const read=pos=>type===3?b.readFloatLE(pos):bits===8?(b[pos]-128)/128:b.readIntLE(pos,bits/8)/2**(bits-1)
  const selected=survivingChannel(n,channels,(i,c)=>read(audio+(first+i)*stride+c*bits/8))
  for(let j=0,pos=audio+first*stride;j<n;j++){
    let sum=0
    for(let c=0;c<channels;c++,pos+=bits/8){
      const v=read(pos)
      assert(Number.isFinite(v),invalid)
      if(selected<0||c===selected)sum+=v
    }
    samples[j]=Math.max(-1,Math.min(1,selected<0?sum/channels:sum))
  }
  return {samples,rate}
}
// A near-perfect phase inversion can make a stereo recording disappear
// when folded down. In that case alone, keep the strongest channel.
function survivingChannel(n,count,at){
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
async function compressed(src,format,start,duration) {
  const Decoder=format==='mp3'?(await import('mpg123-decoder')).MPEGDecoder:(await import('@wasm-audio-decoders/flac')).FLACDecoder
  const d=new Decoder()
  await d.ready
  let rate, written=0, offset=0, out
  function take(frame){
    const {channelData:cs,sampleRate:sr,samplesDecoded:n}=frame
    if(!n)return
    assert(sr>=8000 && sr<=192000 && cs.length>=1 && cs.length<=8 && (!rate||sr===rate),invalid)
    if(!rate){rate=sr; out=new Float32Array(Math.round(rate*duration))}
    const from=Math.max(0,Math.round(start*rate)-offset)
    const selected=survivingChannel(n,cs.length,(i,c)=>cs[c][i])
    for(let i=from;i<n&&written<out.length;i++){
      let sum=0
      if(selected>=0)sum=cs[selected][i]
      else for(let c=0;c<cs.length;c++)sum+=cs[c][i]/cs.length
      assert(Number.isFinite(sum),invalid)
      out[written++]=Math.max(-1,Math.min(1,sum))
    }
    offset+=n
  }
  try{
    for(let p=0;p<src.length && (!out||written<out.length);p+=65536)take(await d.decode(src.subarray(p,p+65536)))
    if(d.flush&&(!out||written<out.length))take(await d.flush())
  }finally{d.free()}
  assert(rate,invalid); assert(written,'起点已超过录音时长。')
  return {samples:out.subarray(0,written),rate}
}
// 32-tap, phase-quantized windowed sinc. Low-pass before reducing the sample rate.
export function resample(x,rate) {
  if(rate===48000)return x
  const ratio=rate/48000, out=new Float32Array(Math.round(x.length/ratio))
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
export async function decode(src,file,start,seconds) {
  assert(src.length>44 && src.length<=cap,'只支持不超过 96 MiB 的完整录音。')
  const format=file.split('.').at(-1).toLowerCase()
  const {samples,rate}=format==='wav'?wav(src,start,seconds):await compressed(src,format,start,seconds)
  assert(samples.length/rate>=2,'有效录音不足 2 秒，请改选较长片段。')
  return resample(samples,rate)
}
