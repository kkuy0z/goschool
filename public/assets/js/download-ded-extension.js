(() => {
  const button = document.getElementById("ded-download-btn");
  if (!button) return;
  button.href = "/downloads/goschool-extensao-ded.zip?v=0.2.0";
  button.download = "goschool-extensao-ded.zip";
  button.removeAttribute("target");
})();