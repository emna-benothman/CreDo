import { readFileSync, writeFileSync } from "node:fs";
const k=(readFileSync(".env","utf8").match(/^GEMINI_API_KEY=(.*)$/m)||[])[1].trim();
const H={"content-type":"application/json","x-goog-api-key":k};
const text="عندك سبعمية و اثنين و تسعين دينار و خمسمية مليم، الفلوس تطير كي العصافير.";
const B="https://generativelanguage.googleapis.com/v1beta/models/";
const variants={
  plain: {contents:[{role:"user",parts:[{text}]}]},
  prefix_en: {contents:[{role:"user",parts:[{text:"Say in a natural Tunisian Arabic accent (Tunis), warm and friendly: "+text}]}]},
  sysinstr: {systemInstruction:{parts:[{text:"You read Tunisian Arabic (derja, not Modern Standard Arabic) aloud, with a natural accent from Tunis, warm and at a normal speaking pace. Read only the user's text."}]},contents:[{role:"user",parts:[{text}]}]},
};
async function tts(model,body,voice="Puck"){
  const r=await fetch(B+model+":generateContent",{method:"POST",headers:H,body:JSON.stringify({...body,generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}})});
  const j=await r.json(); if(!r.ok) return {status:r.status,err:JSON.stringify(j).slice(0,200)};
  const p=(j.candidates?.[0]?.content?.parts||[]).find(p=>p.inlineData); return {status:200,mime:p.inlineData.mimeType,bytes:Buffer.from(p.inlineData.data,"base64")};
}
function wav(pcm,rate=24000){const h=Buffer.alloc(44);h.write("RIFF",0);h.writeUInt32LE(36+pcm.length,4);h.write("WAVEfmt ",8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(rate*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write("data",36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm]);}
async function stt(buf){
  const r=await fetch(B+"gemini-3.5-flash-lite:generateContent",{method:"POST",headers:H,body:JSON.stringify({contents:[{parts:[{text:"Transcribe exactly what is said, nothing else. Arabic in Arabic script."},{inline_data:{mime_type:"audio/wav",data:buf.toString("base64")}}]}]})});
  const j=await r.json(); return (j.candidates?.[0]?.content?.parts||[]).map(p=>p.text).join("").trim();
}
for (const model of ["gemini-3.8-flash-lite-tts","gemini-3.8-flash-tts"]) for (const [name,body] of Object.entries(variants)) {
  const t0=Date.now(); const r=await tts(model,body);
  if(r.status!==200){console.log(model,name,r.status,r.err);continue;}
  const pcm=/wav/i.test(r.mime)?r.bytes.subarray(44):r.bytes; const secs=(pcm.length/2/24000).toFixed(1);
  const w=/wav/i.test(r.mime)?r.bytes:wav(r.bytes); writeFileSync(`${process.env.TEMP}/v_${model}_${name}.wav`,w);
  console.log(model,name,r.mime,secs+"s",(Date.now()-t0)+"ms","->",await stt(w));
}
