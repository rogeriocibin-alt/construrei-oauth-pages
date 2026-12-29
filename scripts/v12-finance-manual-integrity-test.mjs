import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
const source=readFileSync(new URL('../supabase/functions/cr-finance-v12-safe-trello-candidate-20261021/index.ts',import.meta.url),'utf8');
const tmp=mkdtempSync(join(tmpdir(),'cr-v12-fixture-'));
process.on('exit',()=>rmSync(tmp,{recursive:true,force:true}));
const edge=join(tmp,'edge.ts');writeFileSync(edge,source.replace(/^import [^\n]+\n/,''));
const html=readFileSync(new URL('../production/dashboard-financeiro-v12-operacoes-homologada-20261023/index.html',import.meta.url),'utf8');
let scriptCount=0;for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){if(/type=['"]application\/json|src=/.test(m[1]))continue;new vm.Script(m[2]);scriptCount++}assert(scriptCount>=20);
assert.match(html,/if\(!S.manualBankMovement&&r.status==="COMMITTED"&&r.committed===true\)/);
assert.match(html,/v12ProtectedWrite\("status",sent\)/);
assert.match(html,/JSON\.stringify\(p\)!==S.manualPreviewPayload/);
assert.match(html,/V12_SOMENTE_LEITURA/);
assert.doesNotMatch(html,/SUPABASE_SERVICE_ROLE_KEY|sb_secret_[A-Za-z0-9]{16}|TRELLO_API_TOKEN|TRELLO_API_KEY/);
let handler;globalThis.Deno={env:{get:k=>({SUPABASE_SERVICE_ROLE_KEY:"mock-service",TRELLO_API_KEY:"mock-key",TRELLO_API_TOKEN:"mock-token"})[k]||""},serve:f=>handler=f};
const ledger=[],cardId="1234567890abcdef12345678",url="https://trello.com/c/ABC12345";
let desc="MOVIMENTAÇÕES FINANCEIRAS:\nCustos:\n",writes=0,mode="",stale=0;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
const line=p=>p.date.slice(8,10)+"/"+p.date.slice(5,7)+" - R$"+Number(p.amount.replace(",",".")).toFixed(2).replace(".",",")+" "+p.category+" - "+p.counterparty+" - Ref. "+p.reference;
globalThis.fetch=async(input,init={})=>{
 const u=new URL(input),method=init.method||"GET",p=init.body?JSON.parse(init.body):{};
 if(u.pathname.includes("central-gestao-api"))return json({ok:true,role:"ADMIN_MASTER_ROGERIO"});
 if(u.hostname==="api.trello.com"){
  if(stale>0){stale--;return json({id:cardId,desc:"Custos:",shortUrl:url})}
  return json({id:cardId,desc,shortUrl:url});
 }
 if(u.pathname.includes("manual-cora-candidate")){
  const l=line(p);
  if(u.searchParams.get("api")==="manual-cora-preview")return json(desc.includes(l)?{ok:true,duplicate:true,line:l,trello_url:url}:{ok:true,target:{case:p.case,line:l,trello_url:url}});
  writes++;desc+="\n"+l+"\n";
  if(mode==="stale")stale=1;
  if(mode==="lost_ack")throw Error("network timeout");
  if(mode==="review")stale=3;
  return json({ok:true,committed:true,target:{line:l}});
 }
 if(u.pathname.endsWith("/cr_finance_v12_operations")){
  if(method==="PATCH"){
   const rec=ledger.find(x=>"eq."+x.operation_id===u.searchParams.get("operation_id")&&"eq."+x.fingerprint===u.searchParams.get("fingerprint")&&"eq."+x.status===u.searchParams.get("status"));
   if(!rec)return json([]);Object.assign(rec,p);return json([rec]);
  }
  const or=u.searchParams.get("or"),id=or?.match(/operation_id\.eq\.([^,]+)/)?.[1],fp=or?.match(/fingerprint\.eq\.([^\)]+)/)?.[1];
  return json(ledger.filter(x=>x.operation_id===id||x.fingerprint===fp));
 }
 if(u.pathname.endsWith("cr_finance_v12_claim")){
  if(ledger.some(x=>x.operation_id===p.p_operation_id||x.fingerprint===p.p_fingerprint||x.card_id===p.p_card_id&&x.status!=="COMMITTED"))return json({ok:false,error:"DUPLICATE_ECONOMIC_EVENT_OR_CARD_LOCKED"});
  ledger.push({operation_id:p.p_operation_id,fingerprint:p.p_fingerprint,card_id:p.p_card_id,payload:p.p_payload,status:"PENDING",trello_url:null});return json({ok:true,claimed:true});
 }
 if(u.pathname.endsWith("cr_finance_v12_finish")){
  const x=ledger.find(x=>x.operation_id===p.p_operation_id&&x.fingerprint===p.p_fingerprint);assert(x);if(x.status==="PENDING")Object.assign(x,{status:p.p_status,trello_url:p.p_trello_url,error_code:p.p_error_code});return json({ok:x.status===p.p_status,status:x.status});
 }
 throw Error("Unexpected mock URL "+u);
};
await import(pathToFileURL(edge).href);
const base={case:"123-26",direction:"OUT",date:"2026-12-28",amount:"123,45",category:"Mão de Obra",counterparty:"PRESTADOR FICTICIO",description:"",reference:"",operation_id:"test-operation-0001"};
async function call(action,p=base,token="mock-session-12345"){let r=await handler(new Request("https://mock/functions/v1/safe?action="+action,{method:"POST",headers:{"x-cr-session":token},body:JSON.stringify(p)}));return {status:r.status,body:await r.json()}}
let r=await call("preview");assert.equal(r.body.preview,true);assert.equal(writes,0);
mode="stale";r=await call("commit");assert.equal(r.body.status,"COMMITTED");assert.equal(writes,1);
r=await call("commit");assert.equal(r.body.duplicate,true);assert.equal(writes,1);
let duplicate={...base,operation_id:"test-operation-0002"};r=await call("preview",duplicate);assert.equal(r.body.status,"COMMITTED");assert.equal(r.body.operation_id,base.operation_id);assert.equal(writes,1);
r=await call("status",duplicate);assert.equal(r.body.status,"COMMITTED");
r=await call("commit",{...base,amount:"123,46"});assert.equal(r.body.error,"OPERATION_ID_CONFLICT");assert.equal(writes,1);
mode="lost_ack";let p={...base,operation_id:"test-operation-0003",amount:"123,46"};r=await call("commit",p);assert.equal(r.body.status,"COMMITTED");assert.equal(writes,2);
mode="review";p={...base,operation_id:"test-operation-0004",amount:"123,47"};r=await call("commit",p);assert.equal(r.body.error,"REVIEW_REQUIRED");assert.equal(writes,3);
mode="";r=await call("status",p);assert.equal(r.body.recoverable,true);r=await call("preview",p);assert.equal(r.body.recovery,true);r=await call("commit",p);assert.equal(r.body.status,"COMMITTED");assert.equal(writes,3);
r=await call("commit",{...base,operation_id:"test-operation-0005",amount:"123,48"},"");assert.equal(r.status,401);assert.equal(writes,3);
console.log("PASS: prévia sem escrita, confirmação com leitura tardia, idempotência, impressão digital duplicada, conflito de payload, ACK perdido, recuperação de revisão somente no ledger e autenticação.");
