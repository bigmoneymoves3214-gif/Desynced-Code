// Deterministic stdio server for protocol/lifecycle tests, never used by the app.
import { writeFileSync } from 'node:fs';
const [mode, pidFile] = process.argv.slice(2);
if (pidFile) writeFileSync(pidFile, String(process.pid));
let buffer = Buffer.alloc(0), uri, init, navigation;
const send = value => { const b = Buffer.from(JSON.stringify(value)); process.stdout.write(`Content-Length: ${b.length}\r\n\r\n`); process.stdout.write(b); };
function message(m) {
  if (m.method === 'initialize') { init=m.id; send({jsonrpc:'2.0',id:41,method:'workspace/configuration',params:{items:[{}]}}); }
  else if (m.id===41) { if (JSON.stringify(m.result)!=='[null]') process.exit(3); send({jsonrpc:'2.0',id:init,result:{capabilities:{positionEncoding:'utf-16',definitionProvider:true,referencesProvider:true}}}); }
  else if (m.method==='textDocument/didOpen') uri=m.params.textDocument.uri;
  else if (m.method==='textDocument/definition' || m.method==='textDocument/references') {
    if (mode==='hang') return;
    navigation=m.id;send({jsonrpc:'2.0',id:42,method:'workspace/applyEdit',params:{edit:{}}});
  }
  else if (m.id===42) {
    if (m.result.applied!==false) process.exit(4);
    send({jsonrpc:'2.0',method:'textDocument/publishDiagnostics',params:{uri,diagnostics:[]}});
    send({jsonrpc:'2.0',id:navigation,result:[{targetUri:uri,targetSelectionRange:{start:{line:0,character:4},end:{line:0,character:10}}}]});
  }
  else if(m.method==='shutdown') send({jsonrpc:'2.0',id:m.id,result:null});
  else if(m.method==='exit') process.exit(0);
}
process.stdin.on('data', chunk=>{
 buffer=Buffer.concat([buffer,chunk]);
 while(true){const end=buffer.indexOf('\r\n\r\n');if(end<0)return;
 const length=Number(/Content-Length:\s*(\d+)/i.exec(buffer.subarray(0,end).toString())[1]);if(buffer.length<end+4+length)return;
 const body=buffer.subarray(end+4,end+4+length);buffer=buffer.subarray(end+4+length);message(JSON.parse(body));}
});
