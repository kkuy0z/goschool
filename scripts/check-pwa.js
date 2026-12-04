const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const requiredFiles = [
  "public/manifest.json",
  "public/sw.js",
  "public/assets/js/pwa-register.js",
  "public/icons/pwa.svg",
];
const requiredPages = [
  "public/perfis/compartilhado/inicio.html",
  "public/perfis/compartilhado/login.html",
  "public/perfis/administrador/adm.html",
  "public/perfis/aluno/aluno.html",
  "public/perfis/professor/professor.html",
  "public/perfis/compartilhado/config.html",
  "public/perfis/compartilhado/reservas.html",
  "public/perfis/compartilhado/cardapio.html",
  "public/perfis/administrador/desperdicio.html",
  "public/perfis/administrador/estoque.html",
];

const errors = [];

function collectHtmlFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectHtmlFiles(entryPath);
    return entry.isFile() && entry.name.toLowerCase().endsWith(".html") ? [entryPath] : [];
  });
}

const profileHtmlFiles = collectHtmlFiles(path.join(root, "public/perfis"));
for (const file of profileHtmlFiles) {
  const html = fs.readFileSync(file, "utf8");
  const relativeFile = path.relative(root, file).split(path.sep).join("/");
  const titleMatch = html.match(new RegExp("<title[^>]*>([^<]+)</title>", "i"));
  if (!html.toLowerCase().includes('lang="pt-br"')) {
    errors.push(`Página sem idioma pt-BR declarado: ${relativeFile}`);
  }
  if (!titleMatch || !titleMatch[1].trim()) {
    errors.push(`Página sem título HTML válido: ${relativeFile}`);
  }
  if (titleMatch && titleMatch[1].trim().startsWith("GOSchool")) {
    errors.push(`Padronize a marca no título para GoSchool: ${relativeFile}`);
  }
}
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(root, file))) errors.push(`Arquivo obrigatório ausente: ${file}`);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(root, "public/manifest.json"), "utf8"));
} catch (error) {
  errors.push(`Manifest inválido: ${error.message}`);
}

if (manifest) {
  const startPage = path.join(root, "public", String(manifest.start_url || "").replace(/^\//, ""));
  if (manifest.start_url && !fs.existsSync(startPage)) errors.push(`Página inicial do manifest não encontrada: ${manifest.start_url}`);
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
  const canonicalStartPage = "/perfis/compartilhado/inicio.html";
  if (!sw.includes(canonicalStartPage) || !sw.includes(`caches.match("${canonicalStartPage}")`)) {
    errors.push("O fallback offline deve apontar para a página inicial canônica presente no app shell.");
  }
  if (!sw.includes('addEventListener("push"') || !sw.includes('addEventListener("notificationclick"')) {
    errors.push("O Service Worker precisa tratar recebimento e clique de notificações push.");
  }
}

const registerPath = path.join(root, "public/assets/js/pwa-register.js");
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
  if (!content.includes('rel="manifest"') || !content.includes("/manifest.json")) {
    errors.push(`Página sem referência ao manifest: ${page}`);
  }
  if (!content.includes("/pwa-register.js")) {
    errors.push(`Página sem registro da PWA: ${page}`);
  }
}

const gatewayPath = path.join(root, "services/gateway/src/server.js");
if (fs.existsSync(gatewayPath)) {
  const gateway = fs.readFileSync(gatewayPath, "utf8");
  if (
    !gateway.includes('pathname.startsWith("/perfis/")') ||
    !gateway.includes('pathname.toLowerCase().endsWith(".html")') ||
    !gateway.includes("if (isCanonicalProfilePage) return next();")
  ) {
    errors.push("O Gateway precisa preservar os caminhos canônicos das páginas HTML da PWA.");
  }
}

if (errors.length) {
  console.error("Verificação PWA encontrou problemas:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Verificação PWA concluída: manifest, Service Worker, instalação e ${requiredPages.length} páginas principais.`);
