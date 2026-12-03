const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const requiredFiles = [
  "public/manifest.webmanifest",
  "public/sw.js",
  "public/pwa-register.js",
  "public/icons/goschool.svg",
];
const requiredPages = [
  "public/inicio.html",
  "public/login.html",
  "public/adm.html",
  "public/aluno.html",
  "public/professor.html",
  "public/config.html",
  "public/reservas.html",
  "public/cardapio.html",
  "public/desperdicio.html",
  "public/estoque.html",
];

const errors = [];
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(root, file))) errors.push(`Arquivo obrigatório ausente: ${file}`);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(root, "public/manifest.webmanifest"), "utf8"));
} catch (error) {
  errors.push(`Manifest inválido: ${error.message}`);
}

if (manifest) {
  for (const field of ["name", "short_name", "start_url", "scope", "display", "icons"]) {
    if (!manifest[field] || (Array.isArray(manifest[field]) && !manifest[field].length)) {
      errors.push(`Campo obrigatório ausente no manifest: ${field}`);
    }
  }
  if (manifest.display !== "standalone" && manifest.display !== "fullscreen") {
    errors.push("O manifest precisa permitir abertura em modo standalone ou fullscreen.");
  }
  for (const icon of manifest.icons || []) {
    const iconPath = path.join(root, "public", String(icon.src || "").replace(/^\//, ""));
    if (!icon.src || !fs.existsSync(iconPath)) errors.push(`Ícone do manifest não encontrado: ${icon.src || "(sem src)"}`);
  }
}

const swPath = path.join(root, "public/sw.js");
if (fs.existsSync(swPath)) {
  const sw = fs.readFileSync(swPath, "utf8");
  for (const marker of ['addEventListener("install"', 'addEventListener("activate"', 'addEventListener("fetch"']) {
    if (!sw.includes(marker)) errors.push(`Service Worker sem evento obrigatório: ${marker}`);
  }
  if (!sw.includes('"/api/"') || !sw.includes('"/auth/"')) {
    errors.push("O Service Worker deve manter APIs e autenticação fora do cache offline.");
  }
  if (!sw.includes('addEventListener("push"') || !sw.includes('addEventListener("notificationclick"')) {
    errors.push("O Service Worker precisa tratar recebimento e clique de notificações push.");
  }
}

const registerPath = path.join(root, "public/pwa-register.js");
if (fs.existsSync(registerPath)) {
  const register = fs.readFileSync(registerPath, "utf8");
  if (!register.includes('navigator.serviceWorker.register("/sw.js"')) {
    errors.push("O registro do Service Worker não foi encontrado.");
  }
  if (!register.includes('"beforeinstallprompt"') || !register.includes('"appinstalled"')) {
    errors.push("O fluxo de instalação da PWA não está completo.");
  }
}

for (const page of requiredPages) {
  const content = fs.existsSync(path.join(root, page))
    ? fs.readFileSync(path.join(root, page), "utf8")
    : "";
  if (!content.includes('rel="manifest"') || !content.includes("/manifest.webmanifest")) {
    errors.push(`Página sem referência ao manifest: ${page}`);
  }
  if (!content.includes("/pwa-register.js")) {
    errors.push(`Página sem registro da PWA: ${page}`);
  }
}

if (errors.length) {
  console.error("Verificação PWA encontrou problemas:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Verificação PWA concluída: manifest, Service Worker, instalação e ${requiredPages.length} páginas principais.`);
