// U4 drainGraceMs real-child-process repro.
// Uses the checkout containing this file; temp fixtures live under os.tmpdir().
// The sandbox is stubbed to return a Node argv; process creation, pipes and timing are real.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const modPath = path.join(ROOT, 'lib/fl-bash.js');
const fl = await import(pathToFileURL(modPath).href);
const BIN = path.join(ROOT, 'vendor/win32-x64/flash-sh.exe');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-u4-repro-'));
const rootRunner = path.join(tmp, 'root-runner.js');
const tailWriter = path.join(tmp, 'tail-writer.js');
fs.writeFileSync(tailWriter, [
  "const fs=require('fs'); const [delay,tag,tailFile]=process.argv.slice(2);",
  "setTimeout(()=>{try{fs.writeFileSync(tailFile,String(Date.now()))}catch(e){} process.stdout.write('TAIL:'+tag+'\\n',()=>process.exit(0));},Number(delay));"
].join('\n'));
fs.writeFileSync(rootRunner, [
  "const {spawn}=require('child_process'); const fs=require('fs'); const path=require('path');",
  "const [delay,tag,exitFile,tailFile]=process.argv.slice(2);",
  "const c=spawn(process.execPath,[path.join(__dirname,'tail-writer.js'),delay,tag,tailFile],{detached:true,stdio:['ignore','inherit','inherit'],windowsHide:true});",
  "c.unref();",
  "process.stdout.write('ROOT:'+tag+'\\n',()=>{try{fs.writeFileSync(exitFile,String(Date.now()))}catch(e){} process.exit(0);});"
].join('\n'));
function makeMockJobs(){ let seq=0; const records=new Map(); return { records, start(spec){ const id='job_'+(++seq); const handle=spec.run(); const rec={id,stdout:'',stderr:'',cursors:spec.output.map(()=>0),tStart:Date.now()}; const drain=()=>{spec.output.forEach((s,i)=>{const r=s.read(rec.cursors[i]);rec.cursors[i]=r.nextOffset;if(r.text){if(s.channel==='stderr')rec.stderr+=r.text;else rec.stdout+=r.text;}})}; const timer=setInterval(drain,10); rec.done=handle.done.then(o=>{clearInterval(timer);drain();rec.outcome=o;rec.tDone=Date.now();return o;}); records.set(id,rec); return id; } }; }
async function runBg(grace, delay, tag){
  const jobs=makeMockJobs();
  const exitFile=path.join(tmp,'exit-'+tag); const tailFile=path.join(tmp,'tail-'+tag);
  const sandboxPolicy={resolve:()=>({mode:'workspace-write',workspaceRoot:tmp,sessionId:'s1'})};
  const sandbox={confine:async()=>({argv:[process.execPath,rootRunner,String(delay),tag,exitFile,tailFile],enforcement:'full'})};
  const ctx={get:(k)=>k==='jobs'?jobs:k==='sandbox'?sandbox:k==='sandboxPolicy'?sandboxPolicy:undefined};
  const cfg=fl.resolveConfig({enabled:true,approval:'off',sandbox:'auto',drainGraceMs:grace},{});
  const def=fl.toolDefinition(ctx,cfg,BIN);
  const res=await def.execute({command:'ignored-sandbox-argv',run_in_background:true},{callId:'c-'+tag,agent:{id:'a1',session:{cwd:tmp}}});
  const rec=jobs.records.get(res.jobId); const outcome=await rec.done;
  const rootExit=fs.existsSync(exitFile)?Number(fs.readFileSync(exitFile,'utf8')):null;
  const tailAt=fs.existsSync(tailFile)?Number(fs.readFileSync(tailFile,'utf8')):null;
  const row={path:'background',grace,delay,tag,status:outcome.status,detail:outcome.detail||'',rootCaptured:rec.stdout.includes('ROOT:'+tag),tailCaptured:rec.stdout.includes('TAIL:'+tag),settleMsFromRootExit:rootExit===null?null:rec.tDone-rootExit,actualTailLagMs:rootExit!==null&&tailAt!==null?tailAt-rootExit:null,stdout:rec.stdout.trim()};
  return row;
}
const holder=path.join(tmp,'fg-holder.js'); const fgTail=path.join(tmp,'fg-tail.js');
fs.writeFileSync(fgTail, [
  "const [delay,tag]=process.argv.slice(2);",
  "setTimeout(()=>{process.stdout.write('FGTAIL:'+tag+'\\n',()=>process.exit(0));},Number(delay));"
].join('\n'));
fs.writeFileSync(holder, [
  "const {spawn}=require('child_process'); const path=require('path');",
  "const [delay,tag]=process.argv.slice(2);",
  "const c=spawn(process.execPath,[path.join(__dirname,'fg-tail.js'),delay,tag],{detached:true,stdio:['ignore','inherit','inherit'],windowsHide:true});",
  "c.unref();",
  "process.stdout.write('FGROOT:'+tag+'\\n',()=>process.exit(0));"
].join('\n'));
async function runFg(grace, delay, tag){
  const t=Date.now();
  const r=await fl.runFlashSh(process.execPath,{command:'x',cwd:tmp,timeoutMs:10000,maxOutputBytes:4096,drainGraceMs:grace,env:{...process.env},wrap:{argv:[process.execPath,holder,String(delay),tag]}});
  return {path:'foreground',grace,delay,tag,elapsedMs:Date.now()-t,exitCode:r.exitCode,error:r.error||'',stdout:(r.stdout||'').trim(),rootCaptured:String(r.stdout||'').includes('FGROOT:'+tag),tailCaptured:String(r.stdout||'').includes('FGTAIL:'+tag)};
}
const rows=[];
rows.push(await runBg(150,800,'bg150'));
rows.push(await runBg(400,800,'bg400'));
rows.push(await runBg(0,800,'bg0'));
rows.push(await runFg(150,800,'fg150'));
rows.push(await runFg(0,600,'fg0'));
for (const row of rows) console.log('ROW '+JSON.stringify(row));
for (const [idx,grace] of [[0,150],[1,400]]) { assert.match(rows[idx].detail,/output pipes closed after process exit/); assert.ok(rows[idx].detail.includes('drainGraceMs='+grace)); assert.equal(rows[idx].rootCaptured,true); assert.equal(rows[idx].tailCaptured,false); assert.ok(rows[idx].settleMsFromRootExit>=grace && rows[idx].settleMsFromRootExit<700,'bg settle '+rows[idx].settleMsFromRootExit); }
assert.doesNotMatch(rows[2].detail,/output pipes closed after process exit/); assert.equal(rows[2].tailCaptured,true); assert.ok(rows[2].settleMsFromRootExit>=700);
assert.match(rows[3].error,/output pipes closed after process exit/); assert.ok(rows[3].error.includes('drainGraceMs=150')); assert.equal(rows[3].rootCaptured,true); assert.equal(rows[3].tailCaptured,false); assert.ok(rows[3].elapsedMs>=150 && rows[3].elapsedMs<700,'fg150 elapsed '+rows[3].elapsedMs);
assert.doesNotMatch(rows[4].error,/output pipes closed after process exit/); assert.equal(rows[4].rootCaptured,true); assert.equal(rows[4].tailCaptured,true); assert.ok(rows[4].elapsedMs>=500,'fg0 elapsed '+rows[4].elapsedMs);
console.log('U4_REPRO_PASS foreground+background');
try { fs.rmSync(tmp,{recursive:true,force:true}); } catch(e) {}
