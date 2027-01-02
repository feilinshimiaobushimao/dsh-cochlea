import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {PNG} from 'pngjs'
import {decode,resample} from '../audio.js'
import {logMel,head,analyze} from '../ear.js'
import {paint,pulses} from '../sense.js'
import {localRun} from '../index.js'

// Synthetic non-musical diagnostic samples. No recordings or music are needed.
function makeWav({rate=8000,seconds=3,bits=16,channels=1,type=1,sample=()=>0}={}){
  const frames=Math.floor(rate*seconds), stride=channels*bits/8
  const b=Buffer.alloc(44+stride*frames)
  b.write('RIFF',0); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16); b.writeUInt16LE(type,20); b.writeUInt16LE(channels,22)
  b.writeUInt32LE(rate,24); b.writeUInt32LE(rate*stride,28); b.writeUInt16LE(stride,32)
  b.writeUInt16LE(bits,34); b.write('data',36); b.writeUInt32LE(frames*stride,40)
  for(let j=0,p=44;j<frames;j++)for(let c=0;c<channels;c++,p+=bits/8){
    const x=sample(j,c)
    if(type===3)b.writeFloatLE(x,p)
    else if(bits===8)b[p]=128+Math.round(128*x)
    else b.writeIntLE(Math.round(x*2**(bits-1)),p,bits/8)
  }
  return new Uint8Array(b)
}
test('WAV PCM integer depths and float, averaging and exact selection',async()=>{
  for(const [bits,type] of [[8,1],[16,1],[24,1],[32,1],[32,3]]){
    const b=makeWav({bits,type,channels:2,sample:(i,c)=>i<8000?.75:c?.25:.5})
    const x=await decode(b,'clip.WAV',1,5)
    assert.equal(x.length,96000)
    assert(Math.abs(x[4000]-.375)<1e-5)
  }
})
test('near-opposite stereo phases retain an audible channel',async()=>{
  const b=makeWav({channels:2,sample:(_i,c)=>c?-.25:.25})
  const x=await decode(b,'phase.wav',0,3)
  assert(Math.abs(x[3800]-.25)<1e-5)
})
test('invalid data, nonfinite samples, empty selection and truncated audio rejected',async()=>{
  await assert.rejects(decode(new Uint8Array(50),'x.wav',0,3),/解码/)
  const x=makeWav()
  await assert.rejects(decode(x.subarray(0,x.length-1),'a.wav',0,3),/解码/)
  await assert.rejects(decode(x,'x.wav',3,4),/起点/)
  await assert.rejects(decode(x,'x.wav',1.2,6),/不足/)
  await assert.rejects(decode(makeWav({bits:32,type:3,sample:()=>NaN}),'x.wav',0,3),/解码/)
})
test('resampling a constant to 48 kHz preserves level away from boundaries',()=>{
  for(const sr of [8000,22050,44100,48000,96000,192000]){
    const y=resample(new Float32Array(sr).fill(.25),sr)
    assert.equal(y.length,48000)
    assert(Math.abs(y[4500]-.25)<1e-6)
  }
})
test('frozen assets match pinned digests',async()=>{
  for(const [file,expected] of [['clap_audio_fp16.onnx','484bebfc9f42d3a22fc75e35c9027d543cc6c191031abf510a55392d5c1dbdd9'],
    ['head.f32','03a9258aad4a07bfffebfbbe0ab6122617e0d50f603969fcd4bb03fb0b921e4a']]){
    const bytes=await readFile(new URL('../assets/'+file,import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'),expected)
  }
})
test('mel dimensions and finite floor match expected frontend',()=>{
  const m=logMel(new Float32Array(48000*3))
  assert.equal(m.length,64064)
  assert(m.every(v=>v===-100))
  assert.throws(()=>logMel(new Float32Array(0)))
  assert.throws(()=>head(new Float32Array(512),new Float32Array(9232)))
})
test('silence does not invent emotion and skips the inference head',async()=>{
  const r=await analyze(new Float32Array(48000*3),{infer:async()=>{throw Error('unexpected')}})
  assert.equal(r.duration,3)
  assert.equal(r.frames.length,30)
  assert(r.segments.every(v=>v.quiet))
  assert.equal(pulses(r.frames),'⟦ ⬛· ⬛· ⬛· ⟧')
})
function frame(fields={}) {
  return {level:.6,v:-.2,t:-.5,a:-.2,hit:0,soft:.3,nostalgia:.25,shade:.25,power:0,light:0,brightness:.3,...fields}
}
test('symbol fallback is bounded, ordered, has no narrative or digits and preserves accents',()=>{
  const blue=Array.from({length:20},()=>frame())
  const red=Array.from({length:20},()=>frame({t:.7,a:.6,power:.8}))
  const yellow=Array.from({length:20},()=>frame({v:.8,light:.6,t:-.5}))
  const a=pulses([...blue,...red,...yellow])
  assert(!/[\p{Letter}\p{Number}]/u.test(a))
  assert.match(a,/🟦.*🟥.*🟨/)
  assert.match(pulses(yellow.map(x=>({...x,play:.68}))),/🟧\+/)
  assert.match(pulses(blue.map(x=>({...x,t:.2,power:.1,a:-.3}))),/🟪/)
  assert.notEqual(a,pulses([...yellow,...red,...blue]))
  assert(!pulses(blue).includes('•'))
  blue[4].hit=.95
  assert(!pulses(blue).includes('•'))
  assert(pulses(blue,true).includes('•'))
  assert(pulses(new Array(36000).fill(frame())).split(/\s+/).length<=182)
})
test('ribbon contains PNG pixels only, is reproducible and changes when the order changes',()=>{
  const a=Array.from({length:10},()=>frame()),b=Array.from({length:10},()=>frame({t:.85,a:.65}))
  const p=paint([...a,...b])
  assert.deepEqual(paint([...a,...b]),p)
  assert(!paint([...b,...a]).equals(p))
  const chunks=[]
  for(let i=8;i<p.length;) {chunks.push(p.toString('ascii',i+4,i+8));i+=12+p.readUInt32BE(i)}
  assert(chunks.every(t=>['IHDR','IDAT','IEND'].includes(t)))
  const decoded=PNG.sync.read(p)
  assert.deepEqual([decoded.width,decoded.height],[1200,408])
})
test('real worker runs frozen ONNX on a noise fixture with no network or microphone',async()=>{
  let state=42
  const noise=makeWav({sample:i=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0
    return (state/2**32-.5)*Math.min(1,i/4000)
  }})
  const out=await localRun({data:noise,file:'noise.wav'},{image:true,start:0,seconds:3},new AbortController().signal)
  assert.equal(out.duration,3)
  assert.doesNotMatch(out.symbols,/[\p{Letter}\p{Number}]/u)
  assert.match(out.symbols,/🟥|🟧|🟨|🟦|🟪|🟩/)
  assert.equal(PNG.sync.read(Buffer.from(out.png)).width,1200)
})
