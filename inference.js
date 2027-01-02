// One job per process. Native ONNX libraries can have incompatible DLLs and
// some abort on unsupported backends. Never load them in the host process.
process.once('message',async({kind,samples,models,options})=>{
  try{
    let result
    if(kind==='sing')result=await (await import('./kiki.js')).sing(samples,models,options)
    else if(kind==='speech')result=(await import('./speech.js')).speech(samples,models,options)
    else if(kind==='environment')result=await (await import('./environment.js')).events(samples,models.ast[0])
    else if(kind==='isolate')result=await (await import('./separate.js')).isolate(samples,models.demucs[0],options.side)
    else throw new Error('unknown job')
    process.send({result},()=>process.exit(0))
  }catch{
    process.send({failed:true},()=>process.exit(1))
  }
})
