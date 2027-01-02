import {assert,invalid,resample,survivingChannel} from './audio.js'

// One reader per request. Pull only as fast as the current inference can run.
class Reader {
  constructor(blocks,bytes){
    this.input=blocks[Symbol.asyncIterator]?.()??blocks[Symbol.iterator]()
    this.left=bytes
    this.block=new Uint8Array()
  }
  async take(size,skip=false){
    assert(Number.isSafeInteger(size)&&size>=0&&size<=this.left,invalid)
    const out=skip?null:Buffer.allocUnsafe(size)
    for(let n=0;n<size;){
      if(!this.block.length){
        const {value,done}=await this.input.next()
        assert(!done&&value instanceof Uint8Array&&value.length>0&&value.length<=this.left,invalid)
        this.block=value
      }
      const length=Math.min(size-n,this.block.length)
      out?.set(this.block.subarray(0,length),n)
      this.block=this.block.subarray(length)
      this.left-=length
      n+=length
    }
    return out
  }
  async finish(){
    await this.take(this.left,true)
    assert((await this.input.next()).done,invalid)
  }
}
async function* wavBytes(r,{start=0,seconds}){
  const h=await r.take(12)
  assert(h.toString('latin1',0,4)==='RIFF'&&h.toString('latin1',8)==='WAVE',invalid)
  let rate,channels,stride,bits,type,size
  for(let j=0;j<200&&r.left>=8;j++){
    const h=await r.take(8),tag=h.toString('latin1',0,4),n=h.readUInt32LE(4)
    assert(n<=r.left,invalid)
    if(tag==='data'){size=n;break}
    if(tag==='fmt '){
      assert(n>=16,invalid)
      const b=await r.take(Math.min(40,n))
      type=b.readUInt16LE()
      if(type===65534&&n>=40)type=b.readUInt16LE(24)
      channels=b.readUInt16LE(2);rate=b.readUInt32LE(4)
      stride=b.readUInt16LE(12);bits=b.readUInt16LE(14)
      await r.take(n-b.length+n%2,true)
    }else await r.take(n+n%2,true)
  }
  assert(size&&rate>=8000&&rate<=192000&&channels>=1&&channels<=8&&
    stride===channels*bits/8&&((type===1&&[8,16,24,32].includes(bits))||(type===3&&bits===32)),invalid)
  const first=Math.round(start*rate)
  let left=Math.min(Math.floor(size/stride)-first,seconds==null?Infinity:Math.round(seconds*rate))
  assert(left>0,'起点已超过录音时长。')
  await r.take(first*stride,true)
  while(left){
    const length=Math.min(left,Math.floor(262144/stride)),b=await r.take(length*stride)
    const read=pos=>type===3?b.readFloatLE(pos):bits===8?(b[pos]-128)/128:b.readIntLE(pos,bits/8)/2**(bits-1)
    yield {rate,channels,length,get:(i,c)=>read(i*stride+c*bits/8)}
    left-=length
  }
  if(seconds==null||!r.left)await r.finish()
}
async function codec(format,head){
  if(format==='mp3')return new (await import('mpg123-decoder')).MPEGDecoder()
  if(format==='flac')return new (await import('@wasm-audio-decoders/flac')).FLACDecoder()
  if(format==='amr'||format==='awb'){
    assert(/^#!AMR(-WB)?\n/.test(head),invalid)
    return (await import('@audio/decode-amr')).decoder()
  }
  assert(['ogg','oga','opus'].includes(format)&&head.startsWith('OggS'),invalid)
  if(head.includes('OpusHead'))return (await import('@audio/decode-opus')).decoder()
  if(head.includes('\x01vorbis'))return new (await import('@wasm-audio-decoders/ogg-vorbis')).OggVorbisDecoder()
  throw Error(invalid)
}
// Track the first frame even when cover art spans many input blocks. The
// header alone provides the lookahead needed to flush tiny final FLAC frames.
function flacBoundary(){
  let top=4,offset=0,done=false,tail=Buffer.alloc(0)
  return {update(bytes){
    if(this.next)return
    const b=Buffer.concat([tail,bytes]),base=offset-tail.length
    if(!offset&&b.length>=42&&b.toString('latin1',0,4)==='fLaC'&&(b[4]&127)===0)
      this.total=b.readUIntBE(21,5)%2**36
    offset+=bytes.length
    while(!done&&top+4<=offset){
      const pos=top-base
      done=!!(b[pos]&128)
      top+=4+b.readUIntBE(pos+1,3)
    }
    if(done&&top+6<=offset){
      const pos=top-base
      if(b[pos]===255&&(b[pos+1]&254)===248){
        this.next=new Uint8Array(64)
        this.next.set(b.subarray(pos,pos+16))
      }
    }
    tail=b.subarray(Math.max(0,b.length-16))
  }}
}
async function* compressed(r,format,{start=0,seconds}){
  const block=['amr','awb'].includes(format)?2048:65536
  let bytes=await r.take(Math.min(r.left,block))
  const d=await codec(format,bytes.toString('latin1',0,128))
  const boundary=format==='flac'?flacBoundary():null
  let offset=0,rate,stop=Infinity
  try{
    await d.ready
    while(offset<stop){
      let frame
      if(bytes){
        boundary?.update(bytes)
        frame=await d.decode(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.length))
      }else if(boundary?.next)frame=await d.decode(boundary.next)
      else if(d.flush)frame=await d.flush()
      const cs=frame?.channelData,sr=frame?.sampleRate
      const n=frame?.samplesDecoded??cs?.[0]?.length
      if(n){
        assert(sr>=8000&&sr<=192000&&cs.length>=1&&cs.length<=8&&(!rate||sr===rate),invalid)
        rate=sr
        const skip=Math.round(start*rate)
        stop=Math.min(boundary?.total||Infinity,seconds==null?Infinity:skip+Math.round(seconds*rate))
        const from=Math.max(0,skip-offset),length=Math.min(n,stop-offset)-from
        if(length>0)yield {rate,channels:cs.length,length,get:(i,c)=>cs[c][from+i]}
        offset+=n
      }
      if(!bytes)break
      bytes=r.left&&offset<stop?await r.take(Math.min(r.left,block)):null
    }
    if(seconds==null||!r.left)await r.finish()
    assert(rate,invalid)
    assert(offset>Math.round(start*rate),'起点已超过录音时长。')
    assert(seconds!=null||!boundary?.total||offset>=boundary.total,'FLAC 未解码完整，请检查文件。')
  }finally{d.free()}
}
const clamp=x=>Math.max(-1,Math.min(1,x))
// Snap a seam to the quietest 100 ms near the nominal minute. Keep >=4s
// for the final pass. Hand over every sample exactly once on an absolute clock.
export function seam(x,rate,limit=60){
  let best=limit*rate,low=Infinity
  for(let i=limit*10;i>=(limit-4)*10;i--){
    let power=0
    const pos=Math.round(i*rate/10),width=Math.round(rate*.05)
    for(let j=pos-width;j<pos+width;j+=4)power+=x[j]*x[j]
    if(power<low){low=power;best=pos}
  }
  return best
}
export async function* pieces(blocks,options){
  const {file,bytes,minimum=2,stereo=false}=options
  assert(Number.isSafeInteger(bytes)&&bytes>44,invalid)
  const reader=new Reader(blocks,bytes),format=file.split('.').at(-1).toLowerCase()
  const input=format==='wav'?wavBytes(reader,options):compressed(reader,format,options)
  let x,side,rate,used=0,processed=0,previous
  const context=options.context
  const limit=()=>context?(processed?54:60):64
  function emit(n){
    const samples=resample(x.slice(0,n),rate)
    const extra=side?resample(side.slice(0,n),rate):undefined
    const start=processed/rate
    // Additional context is consumed only by the lyric recognizer. The
    // music, reference text and duration always belong to the core alone.
    const before=previous
    let after
    if(context&&used>n){
      after=resample(x.slice(n,Math.min(used,n+rate*6)),rate,16000)
      previous=resample(x.slice(n-rate*6,n),rate,16000)
    }
    processed+=n
    used-=n
    x.copyWithin(0,n,n+used)
    side?.copyWithin(0,n,n+used)
    return {samples,side:extra,start,duration:n/rate,before,after,last:used===0}
  }
  try{
    for await(const block of input){
      const {length,channels,get}=block
      if(!rate){
        rate=block.rate
        x=new Float32Array(64*rate)
        if(stereo&&channels===2)side=new Float32Array(x.length)
      }
      const selected=survivingChannel(length,channels,get)
      for(let i=0;i<length;i++){
        if(used===limit()*rate)yield emit(seam(x,rate,limit()-(context?6:4)))
        let sum=0,diff=0
        for(let c=0;c<channels;c++){
          const y=get(i,c)
          assert(Number.isFinite(y),invalid)
          if(selected<0||selected===c)sum+=y
          if(side)diff+=c?-y:y
        }
        x[used]=clamp(selected<0?sum/channels:sum)
        if(side)side[used]=selected<0&&channels===2?clamp(diff*.5):0
        used++
      }
    }
    assert(rate&&(processed+used)/rate>=minimum,'有效录音不足 '+minimum+' 秒，请改选较长片段。')
    if(used)yield emit(used)
  }finally{await reader.input.return?.()}
}
