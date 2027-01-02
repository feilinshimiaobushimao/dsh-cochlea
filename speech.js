import {createRequire} from 'node:module'
import {dirname} from 'node:path'
import {singingSpans,lyric,sideView,chooseTake,similarity} from './singing.js'
import {plain,align} from './timeline.js'
import {track,prosody} from './prosody.js'
import {rms} from './neural.js'

const rate=16000
const cpu={numThreads:2,provider:'cpu',debug:0}
const senseLanguages=['zh','en','ja','ko','yue','auto']
export function chooseEngine(models,{mode,language,asr}){
  const compatible=k=>k==='sensevoice'?senseLanguages.includes(language):
    k==='qwen3-asr'?true:k==='paraformer'?['auto','zh'].includes(language):language!=='yue'
  const whisper=['whisper-small','whisper-base']
  const order=asr!=='auto'?[asr]:mode==='song'?['qwen3-asr',...whisper,'sensevoice','paraformer']:['sensevoice',...whisper,'paraformer','qwen3-asr']
  return order.find(k=>models[k]&&compatible(k))
}
function recognizer(api,files,asr,language){
  const [first,second]=files
  if(asr==='qwen3-asr')return new api.OfflineRecognizer({
    featConfig:{sampleRate:rate,featureDim:128},
    modelConfig:{...cpu,numThreads:4,tokens:'',qwen3Asr:{
      convFrontend:first,encoder:second,decoder:files[2],tokenizer:dirname(files[3]),hotwords:''
    }}
  })
  const engine=asr==='sensevoice'?{senseVoice:{model:first,language,useInverseTextNormalization:1}}:
    asr==='paraformer'?{paraformer:{model:first}}:
    {whisper:{encoder:first,decoder:second,task:'transcribe',language:language==='auto'?'':language,tailPaddings:0}}
  return new api.OfflineRecognizer({
    featConfig:{sampleRate:rate,featureDim:80},
    modelConfig:{...cpu,...engine,numThreads:4,tokens:files.at(-1)}
  })
}
function voiceActivity(api,samples,model,song){
  const detector=new api.Vad({...cpu,sileroVad:{model,windowSize:512,threshold:song ? .27 : .43,
    minSilenceDuration:song ? .44 : .34,minSpeechDuration:.18,maxSpeechDuration:song?10:14},
    sampleRate:rate,numThreads:1},40)
  const rows=[]
  const collect=()=>{
    while(!detector.isEmpty()){
      const part=detector.front(false)
      rows.push({start:Math.max(0,part.start/rate),end:Math.min(samples.length/rate,(part.start+part.samples.length)/rate)})
      detector.pop()
    }
  }
  for(let i=0;i<samples.length;i+=512){detector.acceptWaveform(samples.subarray(i,i+512));collect()}
  detector.flush();collect()
  return rows.filter(r=>r.end-r.start>.1)
}
function speakers(api,samples,models,count){
  const diarizer=new api.OfflineSpeakerDiarization({
    segmentation:{...cpu,pyannote:{model:models.diarization[0]}},
    embedding:{...cpu,model:models.embedding[0]},clustering:count?{numClusters:count}:{threshold:.5},
    minDurationOn:.3,minDurationOff:.4
  })
  const ids=new Map()
  const spans=diarizer.process(samples).sort((a,b)=>a.start-b.start)
  return spans.map(({start,end,speaker})=>{
    if(!ids.has(speaker))ids.set(speaker,String.fromCharCode(65+ids.size%26)+(ids.size>=26?Math.floor(ids.size/26):''))
    return {start,end,speaker:ids.get(speaker)}
  })
}
export function phrases(vad,turns=[],song=false){
  const chunks=[]
  for(const v of vad){
    const cuts=[v.start]
    for(const turn of turns){
      if(turn.start<=cuts.at(-1)+.35||turn.start>=v.end-.35)continue
      const active=align(turns,{start:turn.start-.3,end:turn.start})
      if(active&&active.speaker!==turn.speaker&&active.end<turn.start+.25)cuts.push(turn.start)
    }
    cuts.push(v.end)
    for(let i=1;i<cuts.length;i++){
      const row={start:cuts[i-1],end:cuts[i]}
      const tag=align(turns,row)
      if(tag){
        row.speaker=tag.speaker
        row.overlap=turns.some(t=>t.speaker!==tag.speaker&&
          Math.min(t.end,tag.end,row.end)-Math.max(t.start,tag.start,row.start)>.22)
      }
      const last=chunks.at(-1)
      if(last&&last.speaker===row.speaker&&row.start-last.end<(song ? .58 : .95)
        &&row.end-last.start<=(song?9:13)&&!last.overlap&&!row.overlap)last.end=row.end
      else chunks.push(row)
    }
  }
  return chunks
}
// Suppress high-repetition decoder loops, preserving ordinary repeated words.
export function cleanText(input){
  const s=plain(input)
  if(!/[\p{L}\p{N}]/u.test(s)||/(.{2,16})\1{6,}/iu.test(s)||/(.)\1{11,}/u.test(s))return ''
  if(/^[\[【(（]\s*(?:音乐|音樂|伴奏|掌声|musi[cq]ue?|music|applause|silence|音楽|歌声)\s*[\]】)）]$/iu.test(s))return ''
  return s
}
// SenseVoice may return lexical tokens even when its own event decoder
// recognizes only music or applause. Do not turn those into speech or emotion.
export function nonVerbal(event){
  const tags=String(event??'')
  return !/(?:^|[|])Speech(?:[|]|$)/i.test(tags)&&
    /(?:^|[|])(?:BGM|Music|Applause|Laughter|Cough|Sneeze|Breath|Cry|Noise)(?:[|]|$)/i.test(tags)
}
function tag(input){
  const value=String(input||'').replace(/^<\|/,'').replace(/\|>$/,'')
  return /^[A-Za-z-]{1,16}$/.test(value)?value:''
}
function stressToken(out,when){
  if(!Number.isFinite(when)||!out.timestamps?.length||out.tokens.length!==out.timestamps.length)return
  const i=out.timestamps.findLastIndex(v=>v<=when+.045)
  if(i<0||when-out.timestamps[i]>.52)return
  const token=out.tokens[i].replace(/^▁/,'').trim()
  if(/^[\p{L}\p{N}]+$/u.test(token))return token
}
export function speech(samples,models,options){
  const api=createRequire(import.meta.url)('sherpa-onnx-node')
  const {mode,language,speakers:count}=options,song=mode==='song'||options.split
  const notes=[],rows=[]
  if(rms(samples)<.00032)return {notes:['选区近静音，已跳过听写。'],rows}
  const vad=voiceActivity(api,samples,models.vad[0],song).filter(span=>{
    if(!options.evidence?.length)return true
    return options.evidence.some(e=>e.allowed&&Math.min(span.end,e.end)-Math.max(span.start,e.start)>.1)
  })
  const spans=song?singingSpans(samples,vad,options.evidence):vad
  if(!spans.length)return {notes:['未检测到足够清晰的人声，已跳过听写。歌声和轻声可能漏检。'],rows}
  let turns=[]
  if(count!==1&&(!song||count>1)){
    if(models.diarization&&models.embedding&&samples.length>=5*rate){
      try{turns=speakers(api,samples,models,count)}catch{notes.push('分人失败，保留合并听写。')}
    }else if(count>1)notes.push('分人需要 speakers 模型包及至少 5 秒录音。')
  }
  const asr=chooseEngine(models,options)
  const recognizerInstance=asr?recognizer(api,models[asr],asr,language):null
  if(!asr)notes.push('所选语言没有可用的已安装识别器。保留人声位置和韵律，未推测字词。')
  const frames=options.dictation?null:track(samples)
  const chunks=song&&!turns.length?spans:phrases(spans,turns,song)
  if(song&&spans.some(s=>s.recovered))notes.push('有持续歌声但对话检测未命中，已按声乐区间补听。')
  if(song&&spans.some(s=>s.ensemble))notes.push('可能有合唱或歌剧唱腔，同时演唱的不同声部未逐一分离。')
  const live=options.source==='live'&&options.collect
  let extra=0,disagreed=0,alternate
  function transcribe(rec,x,engine){
    if(!rec||x.length<.32*rate||rms(x)<=.00045)return {text:''}
    const stream=rec.createStream()
    stream.acceptWaveform({samples:x,sampleRate:rate})
    rec.decode(stream)
    const result=rec.getResult(stream)
    const text=cleanText(result.text)
    return {...result,engine,text:song?lyric(text):text}
  }
  let missed=0,excluded=0
  for(let i=0;i<chunks.length;i++){
    const row=chunks[i],prior=chunks[i-1],next=chunks[i+1]
    const a=Math.max(0,Math.round(rate*Math.max(row.start-.20,prior?(prior.end+row.start)/2:0)))
    const b=Math.min(samples.length,Math.round(rate*Math.min(row.end+.24,next?(row.end+next.start)/2:Infinity)))
    const x=samples.slice(a,b)
    let out=transcribe(recognizerInstance,x,asr)
    if(song&&recognizerInstance){
      const attempts=[{...out,primary:true}]
      const retry=(rec,y,engine)=>{
        if(!y)return
        extra++
        const next=transcribe(rec,y,engine)
        if(engine==='sensevoice'&&nonVerbal(next.event))next.text=''
        attempts.push(next)
      }
      if(asr==='sensevoice'&&nonVerbal(out.event))attempts[0].text=''
      if(!live||!out.text){
        const raw=options.raw?.slice(a,b)
        if(raw)retry(recognizerInstance,raw,asr)
        const agreement=()=>attempts.slice(1).some(r=>similarity(r.text,out.text)>.76)
        const separated=options.side?.subarray(a,b)
        if(!agreement()&&separated)retry(recognizerInstance,sideView(x,separated),asr)
        if(!live&&!agreement()&&options.asr==='auto'&&asr==='qwen3-asr'&&
          (!out.text||options.detail==='full'||row.ensemble)){
          const other=['whisper-small','whisper-base'].find(k=>models[k])
          if(other){
            const lang=language==='auto'&&/^[A-Za-z ',.!?\-]{8,}$/.test(out.text)?'en':language
            if(!alternate||alternate.lang!==lang)alternate={rec:recognizer(api,models[other],other,lang),lang}
            retry(alternate.rec,x,other)
          }
        }
      }
      out=chooseTake(attempts)
      row.check=(out.engine&&out.engine!==asr?out.engine+' · ':'')+out.check
      if(out.check.includes('分歧'))disagreed++
    }
    if(asr==='sensevoice'&&nonVerbal(out.event)){excluded++;continue}
    row.text=cleanText(out.text)
    if(!row.text)missed++
    if(out.lang)row.lang=tag(out.lang)
    if(out.emotion&&!song)row.emotion=tag(out.emotion)
    if(frames){
      row.prosody=prosody(frames,row.start,row.end,row.text,song)
      row.stressToken=stressToken(out,row.prosody.stress-a/rate)
    }
    rows.push(row)
  }
  if(extra)notes.push('已额外复听 '+extra+' 次，'+disagreed+' 段有分歧。仅保留实际听写候选。复听接近也可能误听。')
  if(asr==='qwen3-asr'&&language!=='auto')notes.push('Qwen3-ASR 自动辨别语言，指定语言仅用于兼容的辅助识别器。')
  if(excluded)notes.push(excluded+' 段候选仅识别出音乐或非语言声，已跳过听写和语气判断。')
  if(missed&&asr)notes.push(missed+' 段人声未可靠辨清，未补写。')
  return {rows,asr,notes,diarized:!!turns.length}
}
