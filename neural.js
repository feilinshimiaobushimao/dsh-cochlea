import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {availableParallelism} from 'node:os'

export async function session(path,threads=4){
  try{
    const ort=createRequire(import.meta.url)('./assets/ort-cpu/dist/index.js')
    const model=await ort.InferenceSession.create(path,{
      executionProviders:['cpu'],intraOpNumThreads:threads,interOpNumThreads:1,
      graphOptimizationLevel:'all',logSeverityLevel:3
    })
    return {ort,model,backend:'CPU'}
  }catch{
    const ort=await import('./assets/ort/ort.node.min.mjs')
    ort.env.wasm.numThreads=Math.min(threads,availableParallelism())
    ort.env.wasm.proxy=false
    const model=await ort.InferenceSession.create(await readFile(path),{executionProviders:['wasm']})
    return {ort,model,backend:'WASM'}
  }
}
export function disposeAll(feeds){
  for(const tensor of Object.values(feeds??{}))tensor.dispose()
}
export function rms(x){
  let total=0
  for(let i=0;i<x.length;i++)total+=x[i]*x[i]
  return Math.sqrt(total/Math.max(x.length,1))
}
