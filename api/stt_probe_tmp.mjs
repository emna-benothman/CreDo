import { readFileSync } from "node:fs";
const k=(readFileSync(".env","utf8").match(/^GEMINI_API_KEY=(.*)$/m)||[])[1].trim();
const file=process.argv[2];
const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":k},
 body:JSON.stringify({contents:[{parts:[{text:"Transcribe exactly what is said, in the language spoken (Arabic script for Arabic). Also say in one short line: language/dialect heard, and accent quality, speaking speed (slow/normal/fast)."},{inline_data:{mime_type:"audio/wav",data:readFileSync(file).toString("base64")}}]}]})});
const j=await r.json(); console.log(r.status, (j.candidates?.[0]?.content?.parts||[]).map(p=>p.text).join(""));
