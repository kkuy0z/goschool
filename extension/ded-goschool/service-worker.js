const ALLOWED_HOSTS=new Set(["goschool-7jgf.onrender.com","localhost","127.0.0.1"]);
function normalizeBaseUrl(value){
  const url=new URL(String(value||""));
  if(!["https:","http:"].includes(url.protocol)||!ALLOWED_HOSTS.has(url.hostname)||((url.hostname==="localhost"||url.hostname==="127.0.0.1")&&url.protocol!=="http:")||(url.hostname!=="localhost"&&url.hostname!=="127.0.0.1"&&url.protocol!=="https:"))throw new Error("Endereço do GoSchool não permitido.");
  return url.origin;
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type!=="GOSCHOOL_DED_CAPTURE")return;
  try{
    const source=new URL(sender.url||"");
    const allowedDedPage=source.protocol==="https:"&&(
      source.hostname==="dedmais.educacao.mg.gov.br"||
      source.hostname.endsWith(".dedmais.educacao.mg.gov.br")||
      source.hostname==="www.diarioescolardigital.educacao.mg.gov.br"
    );
    if(!allowedDedPage){sendResponse({sucesso:false,erro:"Envio permitido somente a partir de uma página autorizada do DED."});return;}
  }catch{sendResponse({sucesso:false,erro:"Origem da captura inválida."});return;}
  (async()=>{
    const saved=await chrome.storage.local.get(["baseUrl","token"]);
    if(!saved.baseUrl||!saved.token)throw new Error("Extensão ainda não conectada. Abra as opções da extensão e faça o pareamento.");
    const baseUrl=normalizeBaseUrl(saved.baseUrl);
    const response=await fetch(baseUrl+"/api/ded/extensao/capturas",{
      method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+saved.token},
      body:JSON.stringify(message.payload),
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.sucesso)throw new Error(data.erro||"O GoSchool recusou a captura.");
    sendResponse({sucesso:true,data});
  })().catch(error=>sendResponse({sucesso:false,erro:error.message||"Falha ao enviar a captura."}));
  return true;
});
