(() => {
  const button = document.getElementById("ded-download-btn");
  if (!button) return;

  const files = [
    ["ded-goschool/manifest.json", "/downloads/ded-goschool/manifest.json"],
    ["ded-goschool/content.js", "/downloads/ded-goschool/content.js"],
    ["ded-goschool/README.md", "/downloads/ded-goschool/README.md"]
  ];

  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = bytes => {
    let crc = 0xFFFFFFFF;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  };
  const u16 = n => [n & 255, (n >>> 8) & 255];
  const u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

  function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const entry of entries) {
      const name = encoder.encode(entry.name);
      const data = entry.data;
      const crc = crc32(data);
      const local = new Uint8Array([
        ...u32(0x04034B50), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length),
        ...u32(data.length), ...u16(name.length), ...u16(0), ...name, ...data
      ]);
      localParts.push(local);
      const central = new Uint8Array([
        ...u32(0x02014B50), ...u16(20), ...u16(20), ...u16(0x0800),
        ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length),
        ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u32(0), ...u32(offset), ...name
      ]);
      centralParts.push(central);
      offset += local.length;
    }
    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array([
      ...u32(0x06054B50), ...u16(0), ...u16(0), ...u16(entries.length),
      ...u16(entries.length), ...u32(centralSize), ...u32(offset), ...u16(0)
    ]);
    const output = new Uint8Array(offset + centralSize + end.length);
    let position = 0;
    for (const part of localParts) { output.set(part, position); position += part.length; }
    for (const part of centralParts) { output.set(part, position); position += part.length; }
    output.set(end, position);
    return new Blob([output], { type: "application/zip" });
  }

  button.addEventListener("click", async event => {
    event.preventDefault();
    if (button.dataset.downloading === "true") return;
    const original = button.textContent;
    button.dataset.downloading = "true";
    button.setAttribute("aria-busy", "true");
    button.textContent = "Preparando download…";
    try {
      const entries = await Promise.all(files.map(async ([name, url]) => {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error("Não foi possível preparar " + name);
        return { name, data: new Uint8Array(await response.arrayBuffer()) };
      }));
      const zip = buildZip(entries);
      const objectUrl = URL.createObjectURL(zip);
      const download = document.createElement("a");
      download.href = objectUrl;
      download.download = "goschool-extensao-ded.zip";
      document.body.appendChild(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
      button.textContent = "Download iniciado!";
      window.setTimeout(() => { button.textContent = original; }, 2500);
    } catch (error) {
      console.error("[GoSchool] Falha ao montar extensão:", error);
      button.textContent = "Falha no download — tentar novamente";
      window.setTimeout(() => { button.textContent = original; }, 3500);
    } finally {
      button.dataset.downloading = "false";
      button.removeAttribute("aria-busy");
    }
  });
})();