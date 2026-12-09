const $=id=>document.getElementById(id);
const ALLOWED_HOSTS=new Set(["goschool-7jgf.onrender.com","goschool-core.onrender.com","localhost","127.0.0.1"]);
function normalizeBaseUrl(value){
 const url=new URL(String(value||""));
 if(!["https:","http:"].includes(url.protocol)||!ALLOWED_HOSTS.has(url.hostname)||((url.hostname==="localhost"||url.hostname==="127.0.0.1")&&url.protocol!=="http:")||(url.hostname!=="localhost"&&url.hostname!=="127.0.0.1"&&url.protocol!=="https:"))throw new Error("Use o domínio oficial do GoSchool ou localhost para desenvolvimento.");
 return url.origin;
}
(async()=>{const saved=await chrome.storage.local.get(["baseUrl"]);if(saved.baseUrl)$("baseUrl").value=saved.baseUrl;})();
$("connect").addEventListener("click",async()=>{
 $("connect").disabled=true;$("status").textContent="Validando o código…";
 try{
  const baseUrl=normalizeBaseUrl($("baseUrl").value.trim());const codigo=$("code").value.trim();
  if(!codigo)throw new Error("Informe o código gerado no GoSchool.");
  const response=await fetch(baseUrl+"/api/ded/extensao/trocar",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({codigo})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.sucesso||!data.token)throw new Error(data.erro||"Não foi possível conectar a extensão.");
  await chrome.storage.local.set({baseUrl,token:data.token,tokenExpiraEm:Date.now()+90*24*60*60*1000});
  $("code").value="";$("status").textContent="Extensão conectada. Você já pode enviar capturas do DED.";
 }catch(error){$("status").textContent=error.message||"Falha no pareamento.";}
 finally{$("connect").disabled=false;}
});
