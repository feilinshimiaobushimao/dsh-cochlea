import test from 'node:test'
import assert from 'node:assert/strict'
import {PNG} from 'pngjs'
import {pieces,seam} from '../decode.js'
import {validate} from '../audio.js'
import {Journey} from '../journey.js'
import {tool} from '../index.js'
import {localRun} from '../pipeline.js'

function header(seconds,rate=8000,channels=1){
  const bytes=seconds*rate*channels*2
  const b=Buffer.alloc(44)
  b.write('RIFF');b.writeUInt32LE(36+bytes,4);b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(channels,22)
  b.writeUInt32LE(rate,24);b.writeUInt32LE(2*rate*channels,28);b.writeUInt16LE(channels*2,32)
  b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(bytes,40)
  return b
}
function virtual(seconds,rate=8000){
  const bytes=seconds*rate*2+44
  let pulls=0,closed=false
  return {file:'stream.wav',bytes,get pulls(){return pulls},get closed(){return closed},
    async *stream(){
      try{
        const h=header(seconds,rate)
        yield new Uint8Array(h.subarray(0,7));yield new Uint8Array(h.subarray(7))
        for(let i=44;i<bytes;i+=119891){
          pulls++
          yield new Uint8Array(Math.min(119891,bytes-i))
        }
      }finally{closed=true}
    }}
}
test('an expired live speech budget keeps the musical frames and marks the skipped transcription',async()=>{
  const data=Float32Array.from({length:3*16000},(_,i)=>.1*Math.sin(.12*i))
  const opts={...validate({source:'live',mode:'song'}),collect:true,semanticBudget:1}
  const r=await localRun({data,rate:16000},opts,undefined,{offline:true,modelDir:process.cwd()})
  assert.equal(r.frames.length,30)
  assert.match(r.notes,/仅保留音乐听感，未听写人声/)
  assert.equal(r.duration,3)
})
test('automatic selection reaches EOF past six minutes without rounding away the final samples',async()=>{
  const src=virtual(421.375)
  const opts=validate({mode:'speech',speakers:1})
  const r=await localRun(src,opts,undefined,{offline:true,modelDir:process.cwd()})
  assert.equal(r.start,0)
  assert.equal(r.duration,421.375)
  assert(r.parts>=7&&src.closed)
  assert.match(r.notes,/0s–421.375s/)
  assert.match(r.notes,/〔360s–421.38s〕/)
  assert.doesNotMatch(r.notes,/听感变化估计/)
  assert.doesNotMatch(r.symbols,/[\p{Letter}\p{Number}]/u)
})
test('a large DSH attachment flows through the tool without fetching an unselected tail',async()=>{
  const src=virtual(7800)
  const ref={name:src.file,bytes:src.bytes,attachmentId:'mock'}
  assert(ref.bytes>96*1024*1024)
  const ctx={attachments:{readFileStream:()=>src.stream()}}
  const agent={session:{deriveMessages:()=>[{role:'user',content:[{type:'file',attachment:ref}]}]}}
  const d=tool(ctx,{offline:true,modelDir:process.cwd()})
  const q=await d.execute({mode:'speech',start:4000.5,seconds:3},{agent})
  assert.equal(q.start,4000.5)
  assert.equal(q.end,4003.5)
  assert(src.pulls<600&&src.closed)
})
test('streaming WAV keeps stereo, fractions, adjacent ranges and exact sample count',async()=>{
  const rate=8000,total=128.5
  const h=header(total,rate,2),audio=Buffer.alloc(rate*total*4)
  for(let i=0;i<audio.length;i+=4){audio.writeInt16LE(8192,i);audio.writeInt16LE(4096,i+2)}
  const src=[h.subarray(0,13),h.subarray(13),audio.subarray(0,119),audio.subarray(119)]
  const opts={bytes:h.length+audio.length,file:'sample.wav',stereo:true}
  let elapsed=0,count=0,n=0
  for await(const p of pieces(src,opts)){
    assert.equal(p.start,elapsed)
    assert(Math.abs(p.samples[512]-.1875)<.0001)
    assert(Math.abs(p.side[512]-.0625)<.0001)
    elapsed+=p.duration;count++;n+=p.samples.length
  }
  assert.equal(elapsed,total);assert.equal(count,3);assert.equal(n,48000*total)
  const wave=new Float32Array(64*rate).fill(.5)
  wave.fill(0,57*rate,57.2*rate)
  assert.equal(seam(wave,rate),57.1*rate)
})
test('a late source error fails the whole request and closes the reader',async()=>{
  const src=virtual(71)
  src.bytes+=5
  await assert.rejects(localRun(src,validate({mode:'speech'}),undefined,{offline:true,modelDir:process.cwd()}),/解码/)
  assert(src.closed)
})
const f=(v,a,db=-18)=>({level:.8,hit:.1,brightness:.3,v,a,t:-v,soft:0,nostalgia:0,
  shade:0,power:.1,light:.1,play:0,novelty:.1,db})
test('a multi-hour review keeps every time interval in order under bounded compaction',()=>{
  const j=new Journey()
  for(let i=0;i<480;i++){
    const v=i<160?-.7:i<320 ? .7 : 0
    j.append({start:i*24,end:(i+1)*24,quiet:false,frames:Array(240).fill(f(v,v,i<160?-47:-12))})
  }
  assert(j.parts.length<=96)
  assert.equal(j.total,480)
  assert(j.parts.every((p,i)=>p.frames.length<=600&&(!i||p.start===j.parts[i-1].end)))
  const r=j.render({source:'follow',collect:true})
  assert.equal(r.start,0);assert.equal(r.duration,11520)
  assert.equal(r.notes,undefined)
  assert.equal(r.frames.length,18000)
  assert(r.frames[0].level<r.frames.at(-1).level-.35)
  assert(r.frames[0].v<-.5&&r.frames[9000].v>.5&&Math.abs(r.frames.at(-1).v)<.01)
  assert.match(r.symbols,/🟥[\s\S]*🟧/)
  assert(r.symbols.split(/\s+/).length<=182)
  const full=j.render({source:'follow',detail:'full'})
  assert.match(full.notes,/0s–11520s/)
  assert.match(full.notes,/听感变化估计/)
  j.clear()
  assert(!j.parts.length&&!j.total)
})
test('long review uses ordered image rows and shares an absolute scale with semantic excerpts',()=>{
  const j=new Journey('song')
  for(let i=0;i<16;i++){
    const start=5+i*24,end=start+24
    const notes=Array.from({length:44},(_,k)=>'['+(start+k/2)+'s] 听写 "测试片段 '+i+' 句子 '+k+' 12345678901234567890"').join('\n')
    j.append({start,end,frames:Array(240).fill(f(i/18,.3)),notes})
  }
  const r=j.render({image:true})
  const img=PNG.sync.read(r.png)
  assert.deepEqual([img.width,img.height],[1200,816])
  assert.match(r.notes,/第1行约 5s–197s，第2行约 197s–389s/)
  assert.match(r.notes,/文字按各段抽样/)
  assert.match(r.notes,/测试片段 0 [\s\S]+测试片段 7 [\s\S]+测试片段 15 /)
  assert(r.notes.length<19000)
})
