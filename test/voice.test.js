import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readSource} from '../compat.js'
import {tool} from '../index.js'
import {validate,resample,supports} from '../audio.js'
import {parseCommand} from '../manual.js'
import {parseLrc,references,report,plain,align} from '../timeline.js'
import {prosody,track} from '../prosody.js'
import {phrases,chooseEngine,cleanText,nonVerbal} from '../speech.js'
import {evidence,job} from '../pipeline.js'
import {spectrum,inverse} from '../separate.js'
import {candidates,fbank} from '../environment.js'

test('legacy defaults and explicit modes, language, source and time bounds',()=>{
  assert.equal(validate({}).mode,'music')
  assert.equal(validate({source:'live'}).seconds,20)
  assert.equal(validate({mode:'song',file:'song.wav',reference:true}).reference,true)
  for(const extra of [{mode:'bad'},{asr:'shell'},{language:'xyz'},{source:'http'},{detail:'debug'},
    {source:'live',seconds:91},{source:'live',start:1},{source:'live',file:'x.wav'},
    {speakers:9},{speakers:-2},{speakers:1.5},{reference:true},{reference:'file.lrc'},
    {mode:'speech',reference:true,file:'x.wav'}])assert.throws(()=>validate(extra))
  for(const ext of ['wav','mp3','flac','ogg','oga','OPUS','amr','awb'])assert(supports('语音.'+ext))
  for(const file of ['.ogg','name\\unsafe.opus','a.amr:unsafe.ogg','x.wav.exe'])assert.throws(()=>validate({file}))
})
test('command can express semantic modes with spaces, flags and range',()=>{
  const args=parseCommand('--all --lrc --language zh --asr whisper-base --speakers 2 --start 5 --seconds 9 --full "我的 歌.wav"')
  assert.equal(validate(args).file,'我的 歌.wav')
  assert.equal(args.asr,'whisper-base')
  assert.equal(args.speakers,2)
  assert.equal(args.detail,'full')
  assert.equal(parseCommand('-- --odd name.wav').file,'--odd name.wav')
  assert.equal(parseCommand('--live --env').mode,'environment')
  assert.throws(()=>parseCommand('--other item.mp3'))
  assert.throws(()=>parseCommand('--start'))
  assert.throws(()=>validate(parseCommand('--seconds Infinity song.flac')))
})
test('user references spanning a seam are attached once and never sent to the recognizer',()=>{
  const text='[00:28]开场\n[01:21]跨边界\n[01:24]正好切点\n[01:32]结尾'
  const read=references(text,{start:30,reference:true})
  assert.deepEqual(read({start:30,duration:54}).reference,[
    {text:'开场',start:0,end:18},{text:'跨边界',start:51,end:54}])
  const last=read({start:84,duration:11,last:true})
  assert.deepEqual(last.reference,[{text:'正好切点',start:0,end:8},{text:'结尾',start:8,end:11}])
  assert(!last.empty)
  const clipped=references('[00:58]跨段\n[01:04]稍后',{reference:true})
  assert.deepEqual(clipped({start:0,duration:60}).reference,[{text:'跨段',start:58,end:64}])
  assert.deepEqual(clipped({start:60,duration:8,last:true}).reference,[{text:'稍后',start:4,end:8}])
  assert.deepEqual(references(text,{})({start:0,duration:90,last:true}).reference,[])
})
test('local LRC only by explicit request, with Unicode, offsets and multi-stamps',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cochlea-lrc-test-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file='云朵.wav'
  await writeFile(join(root,file),Buffer.alloc(64))
  const referenceText='[offset:+250]\n[00:00.250][00:02.25]云朵\n[00:04.250]日落'
  await writeFile(join(root,'云朵.lrc'),referenceText)
  const open=reference=>readSource({},{},{inbox:root},validate({file,mode:'song',reference}))
  assert.equal((await open(false)).referenceText,undefined)
  const result=await open(true)
  assert.equal(result.referenceText,referenceText)
  assert.deepEqual(parseLrc(referenceText,1,5),[{start:0,end:1,text:'云朵'},{start:1,end:3,text:'云朵'},{start:3,end:5,text:'日落'}])
  await writeFile(join(root,'云朵.lrc'),Buffer.alloc(270000))
  await assert.rejects(open(true),/256 KiB/)
  const agent={session:{deriveMessages:()=>[{role:'user',content:[{type:'file',attachment:{name:file,bytes:64}}]}]}}
  await assert.rejects(readSource({},{agent},{inbox:root},validate({file,reference:true,mode:'song'})),/不会关联/)
})
test('engine selection respects language, installed files and explicit choices',()=>{
  const have={sensevoice:[],paraformer:[],'whisper-small':[],'whisper-base':[]}
  const select=(args,models=have)=>chooseEngine(models,validate(args))
  assert.equal(select({mode:'speech'}),'sensevoice')
  assert.equal(select({mode:'song'}),'whisper-small')
  assert.equal(select({mode:'song',language:'yue'}),'sensevoice')
  assert.equal(select({mode:'speech',language:'fr'}),'whisper-small')
  assert.equal(select({mode:'song',asr:'whisper-base'}),'whisper-base')
  assert.equal(select({mode:'speech',language:'ja',asr:'paraformer'}),undefined)
  assert.equal(select({mode:'speech',asr:'sensevoice'},{'whisper-base':[]}),undefined)
  assert.equal(cleanText('（音乐）'),'')
  assert.equal(cleanText('xyz'.repeat(10)),'')
  assert.equal(cleanText('晚安，晚安。'),'晚安，晚安。')
  assert(nonVerbal('<|BGM|>'))
  assert(nonVerbal('Applause'))
  assert(!nonVerbal('<|Speech|><|BGM|>'))
  assert(!nonVerbal(''))
})
test('speaker transitions split a continuous utterance, neighbors merge and overlaps remain uncertain',()=>{
  const rows=phrases([{start:0,end:4},{start:4.5,end:5}],[{speaker:'A',start:0,end:2},{speaker:'B',start:2,end:5}])
  assert.equal(rows.length,2)
  assert.equal(rows[0].end,2)
  assert.equal(rows[1].speaker,'B')
  assert.equal(rows[1].end,5)
  assert(phrases([{start:1,end:4}],[{speaker:'A',start:1,end:4},{speaker:'B',start:2,end:3}])[0].overlap)
})
test('prosody measures pauses, rising tail and stable modulation without assigning emotions',()=>{
  let phase=0
  const wave=Float32Array.from({length:48000},(_,i)=>{
    const t=i/16000
    phase+=2*Math.PI*(190+(t>2.7?(t-2.7)*360:0))/16000
    return t>=1&&t<1.42?0:.17*Math.sin(phase)
  })
  const f=prosody(track(wave),0,3,'先听这一段')
  assert(Math.abs(f.pitch-190)<4)
  assert.equal(f.tail,'上扬')
  assert(f.pauses.some(p=>p.duration>.3))
  assert(!f.emotion)
  const v=Float32Array.from({length:32000},(_,i)=>{
    phase+=2*Math.PI*(240+7*Math.sin(i/16000*2*Math.PI*5))/16000
    return .2*Math.sin(phase)
  })
  assert(Math.abs(prosody(track(v),0,2,'',true).vibrato.rate-5)<.5)
  assert(prosody(track(new Float32Array(16000)),0,1).quiet)
  assert.equal(resample(wave,16000,44100).length,132300)
})
test('instrumental residue is not enough to authorize decoding a song window',()=>{
  const mix=new Float32Array(16000).fill(.5),residue=new Float32Array(16000).fill(.12)
  const music=[{start:0,end:1,voice:.012}],speech=[{start:0,end:1,voice:.63}]
  assert(!evidence(mix,residue,music,music)[0].allowed)
  assert(!evidence(mix,residue,[],[])[0].allowed)
  assert(evidence(mix,residue,music,speech)[0].allowed)
  assert(evidence(mix,residue,speech,[])[0].allowed)
})
test('AST features are finite, zero-padded before normalization, candidates are bounded',()=>{
  const features=fbank(new Float32Array(16000))
  assert.equal(features.length,1024*128)
  assert(features.every(Number.isFinite))
  assert(features[0]<0&&features.at(-1)>.4)
  const logits=new Float32Array(527).fill(-10)
  assert.deepEqual(candidates(logits),[])
  logits[0]=2;logits[1]=6
  assert.deepEqual(candidates(logits),[{name:'Speech',score:.88}])
  assert.throws(()=>candidates([]))
})
test('STFT, channel order and overlap-add preserve a diagnostic signal',()=>{
  const x=Float32Array.from({length:343980},(_,i)=>.23*Math.sin(2*Math.PI*310*i/44100))
  const y=inverse(spectrum(x))
  assert.equal(y.length,x.length)
  assert(Math.max(...y.subarray(0,2000).map((v,i)=>Math.abs(v-x[i])))<.0001)
  const err=Math.sqrt(y.reduce((sum,v,i)=>sum+(v-x[i])**2,0)/x.length)
  assert(err<.0001)
})
test('semantic output keeps image as a nested PTC value and separate native text block',async()=>{
  const img={attachmentId:'ok',mediaType:'image/png',bytes:72}
  const ctx={llm:{resolveModelInfo:async()=>({inputModalities:['text','image']})},
    attachments:{async *readFileStream(){yield new Uint8Array(70)},saveImages:async()=>[img]}}
  const agent={options:{provider:'p',model:'m'},session:{deriveMessages:()=>[
    {role:'user',content:[{type:'file',attachment:{name:'x.opus',bytes:70}}]}]}}
  const d=tool(ctx,{},async()=>({duration:3,notes:'转写线索',png:new Uint8Array(72),symbols:'unused'}))
  const r=await d.execute({mode:'speech'},{agent})
  assert.equal(r.type,undefined)
  assert.deepEqual(r.visual,{type:'image',attachment:img})
  assert.deepEqual(d.output.render({},r),[r.visual,{type:'text',text:'转写线索'}])
  assert(!('symbols' in r))
})
test('timelines are offset once, source-labeled, bounded and cleaned',()=>{
  const options=validate({mode:'song',start:10})
  const rows=[{start:0,end:1,text:'测试\n文字',speaker:'A',prosody:{tail:'上扬'}},
    {start:1,end:2,text:'再见',speaker:'A',prosody:{tail:'下落'}}]
  const ref=parseLrc('[00:10.0]用户原文',10,3)
  const text=report({options,rows,reference:ref})
  assert.match(text,/10s–11s/)
  assert.match(text,/句尾音高对照/)
  assert.match(text,/用户 LRC/)
  assert.match(text,/不可信/)
  assert(!text.includes('测试\n文字'))
  assert.equal(plain('a\u202eb'), 'a b')
  assert.equal(align(rows,{start:.9,end:1.7}),rows[1])
  const long=report({options,rows:Array.from({length:180},(_,i)=>({start:i,end:i+1,text:'例'.repeat(170)}))})
  assert.match(long,/限长/)
  assert(long.length<9200)
})
test('pitch contrasts stay beside the actual utterance and never link unidentified or overlapping voices',()=>{
  const options=validate({mode:'speech',start:9})
  const row=(at,speaker,tail,text,overlap=false)=>({start:at,end:at+1,speaker,prosody:{tail},text,overlap})
  const rows=[row(0,'A','下落','先坐车'),row(2,'B','上扬','几点'),row(4,'A','上扬','带伞了吗'),
    row(6,undefined,'上扬','有人吗'),row(8,undefined,'下落','没听到'),
    row(10,'A','下落','重复',true),row(12,'A','上扬','等我')]
  const text=report({options,rows})
  const comparisons=text.split('\n').filter(line=>line.includes('句尾音高对照'))
  assert.equal(comparisons.length,1)
  assert.match(text,/13s–14s.*带伞了吗.*尾音上扬.*14s.*\n  句尾音高对照/)
  assert.match(comparisons[0],/A 在 10s 说完 "先坐车" 时尾音下落。A 在 14s 说完 "带伞了吗" 时尾音上扬/)
  assert.match(text,/话中描述的事件/)
})
test('stress token is only reported as an approximate cue in full detail',()=>{
  const rows=[{text:'我在这里',start:0,end:1.8,stressToken:'在',prosody:{stress:.68,tail:'下落'}}]
  const options=validate({mode:'speech'})
  const basic=report({options,rows})
  assert.match(basic,/本句尾音下落（约1.8s）.*较强音约0.68s/)
  assert.doesNotMatch(basic,/接近"在"/)
  assert.match(report({options:{...options,detail:'full'},rows}),/较强音约0.68s（接近"在"）/)
})
test('native jobs respect cancellation without loading a platform model',async()=>{
  const c=new AbortController()
  const pending=job('speech',new Float32Array(100),{},validate({mode:'speech'}),c.signal)
  c.abort(Error('cancel test'))
  await assert.rejects(pending,/cancel test/)
})
