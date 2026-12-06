(() => {
  const button = document.getElementById("ded-download-btn");
  if (!button) return;
  button.href = "/downloads/goschool-extensao-ded.zip";
  button.download = "goschool-extensao-ded.zip";
  button.removeAttribute("target");
})();